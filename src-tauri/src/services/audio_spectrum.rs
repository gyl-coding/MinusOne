use parking_lot::{Condvar, Mutex};
use std::f32::consts::PI;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc,
};
use std::time::Duration;
use windows::Win32::Media::Audio::Endpoints::IAudioMeterInformation;
use windows::Win32::Media::Audio::{
    eConsole, eMultimedia, eRender, IAudioCaptureClient, IAudioClient, IMMDevice,
    IMMDeviceEnumerator, MMDeviceEnumerator, AUDCLNT_BUFFERFLAGS_SILENT, AUDCLNT_SHAREMODE_SHARED,
    AUDCLNT_STREAMFLAGS_LOOPBACK, DEVICE_STATE_ACTIVE, WAVEFORMATEX, WAVEFORMATEXTENSIBLE,
};
use windows::Win32::System::Com::{
    CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, CLSCTX_ALL,
    COINIT_MULTITHREADED,
};

const FFT_N: usize = 1024;
const BAND_COUNT: usize = 32;
const WAVE_FORMAT_PCM_TAG: u16 = 1;
const WAVE_FORMAT_IEEE_FLOAT_TAG: u16 = 3;
const WAVE_FORMAT_EXTENSIBLE_TAG: u16 = 0xFFFE;
const KSDATAFORMAT_SUBTYPE_IEEE_FLOAT_D1: u32 = 0x0000_0003;
const KSDATAFORMAT_SUBTYPE_PCM_D1: u32 = 0x0000_0001;

type SpectrumCallback = Arc<dyn Fn(Vec<u8>) + Send + Sync + 'static>;

pub struct AudioSpectrumService {
    active: Arc<AtomicBool>,
    wake: Arc<(Mutex<u64>, Condvar)>,
    started: AtomicBool,
}

impl AudioSpectrumService {
    pub fn new() -> Self {
        Self {
            active: Arc::new(AtomicBool::new(false)),
            wake: Arc::new((Mutex::new(0), Condvar::new())),
            started: AtomicBool::new(false),
        }
    }

    pub fn set_active(&self, should_run: bool) {
        let prev = self.active.swap(should_run, Ordering::SeqCst);
        if prev != should_run {
            let (lock, cv) = &*self.wake;
            let mut seq = lock.lock();
            *seq = seq.wrapping_add(1);
            cv.notify_all();
        }
    }

    pub fn start(&self, on_bands: SpectrumCallback) {
        if self.started.swap(true, Ordering::SeqCst) {
            return;
        }
        let active = self.active.clone();
        let wake = self.wake.clone();

        let _ = std::thread::Builder::new()
            .name("m1-audio-spec".to_string())
            .spawn(move || {
                unsafe {
                    let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
                }
                let hann = build_hann_window(FFT_N);
                loop {
                    if !active.load(Ordering::SeqCst) {
                        let (lock, cv) = &*wake;
                        let mut seq = lock.lock();
                        if !active.load(Ordering::SeqCst) {
                            cv.wait(&mut seq);
                        }
                        continue;
                    }

                    run_capture_session(&active, &wake, &hann, &on_bands);
                    if active.load(Ordering::SeqCst) {
                        wait_interruptible(&wake, Duration::from_millis(900));
                    }
                }
                #[allow(unreachable_code)]
                unsafe {
                    CoUninitialize();
                }
            });
    }
}

fn wait_interruptible(wake: &(Mutex<u64>, Condvar), dur: Duration) {
    let (lock, cv) = wake;
    let mut seq = lock.lock();
    let _ = cv.wait_for(&mut seq, dur);
}

#[derive(Clone, Copy)]
enum SampleFmt {
    Float32,
    Pcm16,
    Pcm24,
    Pcm32,
}

fn run_capture_session(
    active: &AtomicBool,
    wake: &(Mutex<u64>, Condvar),
    hann: &[f32; FFT_N],
    on_bands: &SpectrumCallback,
) {
    let setup = unsafe { open_loopback_client() };
    let Some((audio_client, capture_client, sample_rate, channels, fmt)) = setup else {
        return;
    };

    let mut ring = [0.0f32; FFT_N];
    let mut ring_pos: usize = 0;
    let mut smooth = [0.0f32; BAND_COUNT];
    let mut last_sent = [0u8; BAND_COUNT];
    let mut rolling_peak = 0.04f32;
    let mut idle_silent_frames: u32 = 0;
    let band_ranges = build_band_bin_ranges(sample_rate);

    while active.load(Ordering::SeqCst) {
        let mut got_audio = false;
        let mut device_lost = false;

        unsafe {
            loop {
                let packet_frames = match capture_client.GetNextPacketSize() {
                    Ok(n) => n,
                    Err(_) => {
                        device_lost = true;
                        break;
                    }
                };
                if packet_frames == 0 {
                    break;
                }
                let mut data_ptr: *mut u8 = std::ptr::null_mut();
                let mut num_frames: u32 = 0;
                let mut flags: u32 = 0;
                if capture_client
                    .GetBuffer(&mut data_ptr, &mut num_frames, &mut flags, None, None)
                    .is_err()
                {
                    device_lost = true;
                    break;
                }

                let is_silent = (flags & (AUDCLNT_BUFFERFLAGS_SILENT.0 as u32)) != 0
                    || data_ptr.is_null()
                    || num_frames == 0;

                if is_silent {
                    for _ in 0..num_frames {
                        ring[ring_pos] = 0.0;
                        ring_pos = (ring_pos + 1) & (FFT_N - 1);
                    }
                } else {
                    got_audio = true;
                    let ch = channels.max(1) as usize;
                    match fmt {
                        SampleFmt::Float32 => {
                            let samples = std::slice::from_raw_parts(
                                data_ptr as *const f32,
                                (num_frames as usize) * ch,
                            );
                            for frame in samples.chunks_exact(ch) {
                                let mono = if ch >= 2 {
                                    (frame[0] + frame[1]) * 0.5
                                } else {
                                    frame[0]
                                };
                                ring[ring_pos] = mono.clamp(-1.5, 1.5);
                                ring_pos = (ring_pos + 1) & (FFT_N - 1);
                            }
                        }
                        SampleFmt::Pcm16 => {
                            let samples = std::slice::from_raw_parts(
                                data_ptr as *const i16,
                                (num_frames as usize) * ch,
                            );
                            for frame in samples.chunks_exact(ch) {
                                let mono = if ch >= 2 {
                                    ((frame[0] as f32) + (frame[1] as f32)) * (0.5 / 32768.0)
                                } else {
                                    (frame[0] as f32) / 32768.0
                                };
                                ring[ring_pos] = mono;
                                ring_pos = (ring_pos + 1) & (FFT_N - 1);
                            }
                        }
                        SampleFmt::Pcm24 => {
                            let bytes = std::slice::from_raw_parts(
                                data_ptr,
                                (num_frames as usize) * ch * 3,
                            );
                            let decode24 = |b: &[u8]| -> f32 {
                                let v = ((b[0] as i32) << 8)
                                    | ((b[1] as i32) << 16)
                                    | ((b[2] as i32) << 24);
                                (v >> 8) as f32 / 8_388_608.0
                            };
                            for frame in bytes.chunks_exact(ch * 3) {
                                let mono = if ch >= 2 {
                                    (decode24(&frame[0..3]) + decode24(&frame[3..6])) * 0.5
                                } else {
                                    decode24(&frame[0..3])
                                };
                                ring[ring_pos] = mono;
                                ring_pos = (ring_pos + 1) & (FFT_N - 1);
                            }
                        }
                        SampleFmt::Pcm32 => {
                            let samples = std::slice::from_raw_parts(
                                data_ptr as *const i32,
                                (num_frames as usize) * ch,
                            );
                            for frame in samples.chunks_exact(ch) {
                                let mono = if ch >= 2 {
                                    ((frame[0] as f32) + (frame[1] as f32))
                                        * (0.5 / 2_147_483_648.0)
                                } else {
                                    (frame[0] as f32) / 2_147_483_648.0
                                };
                                ring[ring_pos] = mono;
                                ring_pos = (ring_pos + 1) & (FFT_N - 1);
                            }
                        }
                    }
                }

                let _ = capture_client.ReleaseBuffer(num_frames);
            }
        }

        if device_lost {
            break;
        }

        if !got_audio {
            idle_silent_frames = idle_silent_frames.saturating_add(1);
            if idle_silent_frames >= 2 {
                // Decay ring softly to zero when loopback stream stops delivering packets (quiet pause)
                for s in &mut ring {
                    *s *= 0.65;
                }
            }
            if idle_silent_frames >= 40 {
                // Re-probe active render endpoints in case user switched headphones or plays on another device
                break;
            }
        } else {
            idle_silent_frames = 0;
        }

        // Assemble contiguous time-ordered window from ring buffer
        let mut ordered = [0.0f32; FFT_N];
        let first_len = FFT_N - ring_pos;
        ordered[..first_len].copy_from_slice(&ring[ring_pos..]);
        ordered[first_len..].copy_from_slice(&ring[..ring_pos]);

        let raw_bands = compute_32_bands(&ordered, hann, &band_ranges);
        let frame_max = raw_bands.iter().copied().fold(0.0f32, f32::max);
        if frame_max > 0.0012 {
            rolling_peak = (rolling_peak * 0.985).max(frame_max).max(0.015);
        } else {
            rolling_peak = (rolling_peak * 0.97).max(0.015);
        }

        let mut quantized = [0u8; BAND_COUNT];
        for i in 0..BAND_COUNT {
            let norm = if raw_bands[i] < 0.0010 {
                0.0
            } else {
                // Mild perceptual compression so subtle melody & strong beats both read cleanly
                let lin = (raw_bands[i] / rolling_peak).clamp(0.0, 1.0);
                lin.powf(0.72)
            };
            let prev = smooth[i];
            smooth[i] = if norm > prev {
                prev * 0.30 + norm * 0.70
            } else {
                prev * 0.72 + norm * 0.28
            };
            if smooth[i] < 0.015 {
                smooth[i] = 0.0;
            }
            quantized[i] = (smooth[i] * 100.0).round().clamp(0.0, 100.0) as u8;
        }

        let changed = (0..BAND_COUNT).any(|i| {
            let a = quantized[i];
            let b = last_sent[i];
            a.abs_diff(b) >= 3 || ((a == 0) != (b == 0))
        });
        if changed {
            last_sent = quantized;
            on_bands(quantized.to_vec());
        }

        wait_interruptible(wake, Duration::from_millis(42));
    }

    unsafe {
        let _ = audio_client.Stop();
    }
}

unsafe fn pick_active_render_device(enumerator: &IMMDeviceEnumerator) -> Option<IMMDevice> {
    let mut best_dev: Option<IMMDevice> = None;
    let mut best_peak: f32 = 0.0005;

    if let Ok(collection) = enumerator.EnumAudioEndpoints(eRender, DEVICE_STATE_ACTIVE) {
        if let Ok(count) = collection.GetCount() {
            for idx in 0..count {
                if let Ok(dev) = collection.Item(idx) {
                    if let Ok(meter) = dev.Activate::<IAudioMeterInformation>(CLSCTX_ALL, None) {
                        if let Ok(peak) = meter.GetPeakValue() {
                            if peak > best_peak {
                                best_peak = peak;
                                best_dev = Some(dev);
                            }
                        }
                    }
                }
            }
        }
    }

    if best_dev.is_some() {
        return best_dev;
    }

    enumerator
        .GetDefaultAudioEndpoint(eRender, eMultimedia)
        .or_else(|_| enumerator.GetDefaultAudioEndpoint(eRender, eConsole))
        .ok()
}

unsafe fn open_loopback_client() -> Option<(IAudioClient, IAudioCaptureClient, u32, u16, SampleFmt)>
{
    let enumerator: IMMDeviceEnumerator =
        CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL).ok()?;
    let device = pick_active_render_device(&enumerator)?;
    let audio_client: IAudioClient = device.Activate(CLSCTX_ALL, None).ok()?;
    let mix_fmt_ptr = audio_client.GetMixFormat().ok()?;
    if mix_fmt_ptr.is_null() {
        return None;
    }

    let wf = *mix_fmt_ptr;
    let sample_rate = wf.nSamplesPerSec.max(8000);
    let channels = wf.nChannels.max(1);
    let sample_fmt = detect_sample_format(mix_fmt_ptr);

    let init_res = sample_fmt.and_then(|fmt| {
        audio_client
            .Initialize(
                AUDCLNT_SHAREMODE_SHARED,
                AUDCLNT_STREAMFLAGS_LOOPBACK,
                500_000, // 50ms buffer
                0,
                mix_fmt_ptr,
                None,
            )
            .ok()?;
        let cap: IAudioCaptureClient = audio_client.GetService().ok()?;
        audio_client.Start().ok()?;
        Some((audio_client, cap, sample_rate, channels, fmt))
    });

    CoTaskMemFree(Some(mix_fmt_ptr as *const _));
    init_res
}

unsafe fn detect_sample_format(wf_ptr: *const WAVEFORMATEX) -> Option<SampleFmt> {
    let wf = *wf_ptr;
    match wf.wFormatTag {
        WAVE_FORMAT_IEEE_FLOAT_TAG if wf.wBitsPerSample == 32 => Some(SampleFmt::Float32),
        WAVE_FORMAT_PCM_TAG if wf.wBitsPerSample == 16 => Some(SampleFmt::Pcm16),
        WAVE_FORMAT_PCM_TAG if wf.wBitsPerSample == 24 => Some(SampleFmt::Pcm24),
        WAVE_FORMAT_PCM_TAG if wf.wBitsPerSample == 32 => Some(SampleFmt::Pcm32),
        WAVE_FORMAT_EXTENSIBLE_TAG => {
            let ext = *(wf_ptr as *const WAVEFORMATEXTENSIBLE);
            let sub_d1 = ext.SubFormat.data1;
            if sub_d1 == KSDATAFORMAT_SUBTYPE_IEEE_FLOAT_D1 && wf.wBitsPerSample == 32 {
                Some(SampleFmt::Float32)
            } else if sub_d1 == KSDATAFORMAT_SUBTYPE_PCM_D1 && wf.wBitsPerSample == 16 {
                Some(SampleFmt::Pcm16)
            } else if sub_d1 == KSDATAFORMAT_SUBTYPE_PCM_D1 && wf.wBitsPerSample == 24 {
                Some(SampleFmt::Pcm24)
            } else if sub_d1 == KSDATAFORMAT_SUBTYPE_PCM_D1 && wf.wBitsPerSample == 32 {
                Some(SampleFmt::Pcm32)
            } else {
                None
            }
        }
        _ => None,
    }
}

fn build_hann_window(n: usize) -> [f32; FFT_N] {
    let mut w = [0.0f32; FFT_N];
    let denom = (n.saturating_sub(1)).max(1) as f32;
    for (i, slot) in w.iter_mut().enumerate() {
        *slot = 0.5 * (1.0 - (2.0 * PI * (i as f32) / denom).cos());
    }
    w
}

fn build_band_bin_ranges(sample_rate: u32) -> [(usize, usize); BAND_COUNT] {
    let sr = sample_rate as f32;
    let nyquist = sr * 0.5;
    let f_min = 42.0f32;
    let f_max = 14_500.0f32.min(nyquist * 0.92);
    let ratio = (f_max / f_min).powf(1.0 / (BAND_COUNT as f32));
    let bin_hz = sr / (FFT_N as f32);
    let max_bin = FFT_N / 2 - 1;

    let mut ranges = [(1usize, 2usize); BAND_COUNT];
    for (b, slot) in ranges.iter_mut().enumerate() {
        let f0 = f_min * ratio.powi(b as i32);
        let f1 = f_min * ratio.powi((b + 1) as i32);
        let start = ((f0 / bin_hz).floor() as usize).clamp(1, max_bin);
        let end = ((f1 / bin_hz).ceil() as usize).clamp(start + 1, max_bin + 1);
        *slot = (start, end);
    }
    ranges
}

fn compute_32_bands(
    samples: &[f32; FFT_N],
    hann: &[f32; FFT_N],
    ranges: &[(usize, usize); BAND_COUNT],
) -> [f32; BAND_COUNT] {
    let mut re = [0.0f32; FFT_N];
    let mut im = [0.0f32; FFT_N];
    for i in 0..FFT_N {
        re[i] = samples[i] * hann[i];
    }

    fft_in_place(&mut re, &mut im);

    let inv_n = 2.0 / (FFT_N as f32);
    let mut out = [0.0f32; BAND_COUNT];
    for (b, &(start, end)) in ranges.iter().enumerate() {
        let mut sum_sq = 0.0f32;
        let mut cnt = 0usize;
        for k in start..end {
            let mag = (re[k] * re[k] + im[k] * im[k]).sqrt() * inv_n;
            sum_sq += mag * mag;
            cnt += 1;
        }
        let rms = if cnt > 0 {
            (sum_sq / (cnt as f32)).sqrt()
        } else {
            0.0
        };
        // Perceptual tilt compensation: boost mid/high vocal & melody frequencies gently
        let tilt = 1.0 + (b as f32) * 0.11;
        out[b] = rms * tilt;
    }
    out
}

fn fft_in_place(re: &mut [f32; FFT_N], im: &mut [f32; FFT_N]) {
    let n = FFT_N;
    let mut j = 0usize;
    for i in 1..n {
        let mut bit = n >> 1;
        while (j & bit) != 0 {
            j ^= bit;
            bit >>= 1;
        }
        j ^= bit;
        if i < j {
            re.swap(i, j);
            im.swap(i, j);
        }
    }

    let mut len = 2usize;
    while len <= n {
        let half = len >> 1;
        let ang = -2.0 * PI / (len as f32);
        let wlen_re = ang.cos();
        let wlen_im = ang.sin();
        let mut i = 0usize;
        while i < n {
            let mut w_re = 1.0f32;
            let mut w_im = 0.0f32;
            for k in 0..half {
                let u_re = re[i + k];
                let u_im = im[i + k];
                let v_re = re[i + k + half] * w_re - im[i + k + half] * w_im;
                let v_im = re[i + k + half] * w_im + im[i + k + half] * w_re;
                re[i + k] = u_re + v_re;
                im[i + k] = u_im + v_im;
                re[i + k + half] = u_re - v_re;
                im[i + k + half] = u_im - v_im;
                let next_re = w_re * wlen_re - w_im * wlen_im;
                w_im = w_re * wlen_im + w_im * wlen_re;
                w_re = next_re;
            }
            i += len;
        }
        len <<= 1;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fft_bands_respond_to_bass_mid_and_silence() {
        let hann = build_hann_window(FFT_N);
        let ranges = build_band_bin_ranges(48_000);

        let silence = [0.0f32; FFT_N];
        let s_bands = compute_32_bands(&silence, &hann, &ranges);
        assert!(s_bands.iter().all(|&v| v == 0.0));

        let mut bass = [0.0f32; FFT_N];
        for (i, slot) in bass.iter_mut().enumerate() {
            *slot = (2.0 * PI * 75.0 * (i as f32) / 48_000.0).sin();
        }
        let b_bands = compute_32_bands(&bass, &hann, &ranges);
        let bass_peak = b_bands
            .iter()
            .enumerate()
            .max_by(|a, b| a.1.total_cmp(b.1))
            .unwrap()
            .0;
        assert!(bass_peak <= 6, "expected low band peak, got {bass_peak}");

        let mut mid = [0.0f32; FFT_N];
        for (i, slot) in mid.iter_mut().enumerate() {
            *slot = (2.0 * PI * 1200.0 * (i as f32) / 48_000.0).sin();
        }
        let m_bands = compute_32_bands(&mid, &hann, &ranges);
        let mid_peak = m_bands
            .iter()
            .enumerate()
            .max_by(|a, b| a.1.total_cmp(b.1))
            .unwrap()
            .0;
        assert!(
            (14..=22).contains(&mid_peak),
            "expected mid band peak, got {mid_peak}"
        );
    }
}
