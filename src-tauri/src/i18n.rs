//! Host-side internationalization (i18n) for MinusOne.
//! Supports 9 languages with `zh-CN` as the default fallback.

pub const DEFAULT_LANGUAGE: &str = "zh-CN";

pub const SUPPORTED_LANGUAGES: [&str; 9] = [
    "zh-CN", "zh-TW", "en", "ja", "ko", "de", "fr", "es", "ru",
];

/// Normalize any language tag or loose alias into one of the 9 canonical codes.
pub fn normalize_language(raw: &str) -> &'static str {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return DEFAULT_LANGUAGE;
    }
    let lower = trimmed.to_ascii_lowercase().replace('_', "-");
    match lower.as_str() {
        "zh-cn" | "zh-hans" | "zh-sg" | "zh" | "chs" => "zh-CN",
        "zh-tw" | "zh-hant" | "zh-hk" | "zh-mo" | "cht" => "zh-TW",
        "en" | "en-us" | "en-gb" | "en-au" | "en-ca" => "en",
        "ja" | "ja-jp" | "jp" => "ja",
        "ko" | "ko-kr" | "kr" => "ko",
        "de" | "de-de" | "de-at" | "de-ch" => "de",
        "fr" | "fr-fr" | "fr-ca" | "fr-be" | "fr-ch" => "fr",
        "es" | "es-es" | "es-mx" | "es-419" => "es",
        "ru" | "ru-ru" => "ru",
        s if s.starts_with("zh-tw") || s.starts_with("zh-hk") || s.starts_with("zh-hant") => "zh-TW",
        s if s.starts_with("zh") => "zh-CN",
        s if s.starts_with("en") => "en",
        s if s.starts_with("ja") => "ja",
        s if s.starts_with("ko") => "ko",
        s if s.starts_with("de") => "de",
        s if s.starts_with("fr") => "fr",
        s if s.starts_with("es") => "es",
        s if s.starts_with("ru") => "ru",
        _ => DEFAULT_LANGUAGE,
    }
}

#[derive(Debug, Clone, Copy)]
pub struct TrayTexts {
    pub toggle: &'static str,
    pub edit: &'static str,
    pub settings: &'static str,
    pub log: &'static str,
    pub quit: &'static str,
    pub tooltip: &'static str,
}

pub fn tray_texts(lang: &str) -> TrayTexts {
    match normalize_language(lang) {
        "zh-TW" => TrayTexts {
            toggle: "開啟 / 收合側邊欄",
            edit: "進入 / 結束編輯模式",
            settings: "設定與 Pro 啟用",
            log: "開啟記錄檔",
            quit: "結束 MinusOne",
            tooltip: "MinusOne 靈動負一屏",
        },
        "en" => TrayTexts {
            toggle: "Show / Hide Sidebar",
            edit: "Enter / Exit Edit Mode",
            settings: "Settings & Pro License",
            log: "Open Log File",
            quit: "Quit MinusOne",
            tooltip: "MinusOne Desktop Sidebar",
        },
        "ja" => TrayTexts {
            toggle: "サイドバーを表示 / 非表示",
            edit: "編集モード切替",
            settings: "設定と Pro ライセンス",
            log: "ログファイルを開く",
            quit: "MinusOne を終了",
            tooltip: "MinusOne デスクトップサイドバー",
        },
        "ko" => TrayTexts {
            toggle: "사이드바 열기 / 접기",
            edit: "편집 모드 전환",
            settings: "설정 및 Pro 인증",
            log: "로그 파일 열기",
            quit: "MinusOne 종료",
            tooltip: "MinusOne 데스크톱 사이드바",
        },
        "de" => TrayTexts {
            toggle: "Seitenleiste ein-/ausblenden",
            edit: "Bearbeitungsmodus umschalten",
            settings: "Einstellungen & Pro-Lizenz",
            log: "Protokolldatei öffnen",
            quit: "MinusOne beenden",
            tooltip: "MinusOne Desktop-Seitenleiste",
        },
        "fr" => TrayTexts {
            toggle: "Afficher / Masquer le panneau",
            edit: "Activer / Quitter le mode édition",
            settings: "Paramètres et licence Pro",
            log: "Ouvrir le fichier journal",
            quit: "Quitter MinusOne",
            tooltip: "MinusOne Panneau latéral",
        },
        "es" => TrayTexts {
            toggle: "Mostrar / Ocultar barra lateral",
            edit: "Entrar / Salir del modo edición",
            settings: "Ajustes y licencia Pro",
            log: "Abrir archivo de registro",
            quit: "Salir de MinusOne",
            tooltip: "MinusOne Barra lateral",
        },
        "ru" => TrayTexts {
            toggle: "Показать / Скрыть панель",
            edit: "Режим редактирования",
            settings: "Настройки и Pro-лицензия",
            log: "Открыть файл журнала",
            quit: "Выйти из MinusOne",
            tooltip: "MinusOne Боковая панель",
        },
        _ => TrayTexts {
            toggle: "打开 / 收起侧边栏",
            edit: "进入 / 退出编辑模式",
            settings: "设置与 Pro 激活",
            log: "打开日志文件",
            quit: "退出 MinusOne",
            tooltip: "MinusOne 灵动负一屏",
        },
    }
}

pub fn settings_window_title(lang: &str) -> &'static str {
    match normalize_language(lang) {
        "zh-TW" => "MinusOne 設定",
        "en" => "MinusOne Settings",
        "ja" => "MinusOne 設定",
        "ko" => "MinusOne 설정",
        "de" => "MinusOne Einstellungen",
        "fr" => "Paramètres MinusOne",
        "es" => "Ajustes de MinusOne",
        "ru" => "Настройки MinusOne",
        _ => "MinusOne 设置",
    }
}

pub fn capture_editor_title(lang: &str) -> &'static str {
    match normalize_language(lang) {
        "zh-TW" => "MinusOne 截圖標註",
        "en" => "MinusOne Screenshot Editor",
        "ja" => "MinusOne スクリーンショット編集",
        "ko" => "MinusOne 스크린샷 편집",
        "de" => "MinusOne Screenshot-Editor",
        "fr" => "MinusOne Éditeur de capture",
        "es" => "MinusOne Editor de capturas",
        "ru" => "MinusOne Редактор снимков",
        _ => "MinusOne 截图标注",
    }
}

pub fn capture_pin_title(lang: &str) -> &'static str {
    match normalize_language(lang) {
        "zh-TW" => "MinusOne 截圖釘選",
        "en" => "MinusOne Pinned Screenshot",
        "ja" => "MinusOne 画面ピン留め",
        "ko" => "MinusOne 스크린샷 고정",
        "de" => "MinusOne Angehefteter Screenshot",
        "fr" => "MinusOne Capture épinglée",
        "es" => "MinusOne Captura fijada",
        "ru" => "MinusOne Закреплённый снимок",
        _ => "MinusOne 截图固定",
    }
}

pub fn reminder_due_title(lang: &str) -> &'static str {
    match normalize_language(lang) {
        "zh-TW" => "待辦提醒",
        "en" => "Reminder",
        "ja" => "リマインダー",
        "ko" => "할 일 알림",
        "de" => "Erinnerung",
        "fr" => "Rappel",
        "es" => "Recordatorio",
        "ru" => "Напоминание",
        _ => "待办提醒",
    }
}

pub fn reminder_due_fallback_body(lang: &str) -> &'static str {
    match normalize_language(lang) {
        "zh-TW" => "待辦時間已到",
        "en" => "Your reminder is due",
        "ja" => "リマインダーの時間です",
        "ko" => "예정된 알림 시간입니다",
        "de" => "Ihre Erinnerung ist fällig",
        "fr" => "Votre rappel est arrivé à échéance",
        "es" => "Es hora de tu recordatorio",
        "ru" => "Время напоминания наступило",
        _ => "待办时间已到",
    }
}

pub fn file_received_title(lang: &str) -> &'static str {
    match normalize_language(lang) {
        "zh-TW" => "收到檔案",
        "en" => "File Received",
        "ja" => "ファイルを受信しました",
        "ko" => "파일 수신됨",
        "de" => "Datei empfangen",
        "fr" => "Fichier reçu",
        "es" => "Archivo recibido",
        "ru" => "Файл получен",
        _ => "收到文件",
    }
}

fn screen_time_name(lang: &str) -> &'static str {
    match lang {
        "zh-TW" => "螢幕使用時間",
        "en" => "Screen Time",
        "ja" => "スクリーンタイム",
        "ko" => "스크린 타임",
        "de" => "Bildschirmzeit",
        "fr" => "Temps d’écran",
        "es" => "Tiempo de pantalla",
        "ru" => "Экранное время",
        _ => "屏幕时长",
    }
}

/// 内置组件的本地化名称，缺失时使用清单名称。
pub fn plugin_display_name(plugin_id: &str, fallback: &str, lang: &str) -> String {
    let l = normalize_language(lang);
    let key = plugin_id.trim().to_ascii_lowercase();
    let translated = match key.as_str() {
        "plugin.appusage" => screen_time_name(l),
        "plugin.clock" => match l {
            "zh-CN" => "时钟",
            "zh-TW" => "時鐘",
            "en" => "Clock",
            "ja" => "時計",
            "ko" => "시계",
            "de" => "Uhr",
            "fr" => "Horloge",
            "es" => "Reloj",
            "ru" => "Часы",
            _ => "",
        },
        "plugin.weather" => match l {
            "zh-CN" => "天气",
            "zh-TW" => "天氣",
            "en" => "Weather",
            "ja" => "天気",
            "ko" => "날씨",
            "de" => "Wetter",
            "fr" => "Météo",
            "es" => "Clima",
            "ru" => "Погода",
            _ => "",
        },
        "plugin.sysmon" => match l {
            "zh-CN" => "系统占用",
            "zh-TW" => "系統佔用",
            "en" => "System Monitor",
            "ja" => "システムモニター",
            "ko" => "시스템 모니터",
            "de" => "Systemmonitor",
            "fr" => "Moniteur système",
            "es" => "Monitor del sistema",
            "ru" => "Системный монитор",
            _ => "",
        },
        "plugin.calendar" => match l {
            "zh-CN" => "日历",
            "zh-TW" => "行事曆",
            "en" => "Calendar",
            "ja" => "カレンダー",
            "ko" => "캘린더",
            "de" => "Kalender",
            "fr" => "Calendrier",
            "es" => "Calendario",
            "ru" => "Календарь",
            _ => "",
        },
        "plugin.battery" => match l {
            "zh-CN" => "电量",
            "zh-TW" => "電量",
            "en" => "Battery",
            "ja" => "バッテリー",
            "ko" => "배터리",
            "de" => "Akku",
            "fr" => "Batterie",
            "es" => "Batería",
            "ru" => "Батарея",
            _ => "",
        },
        "plugin.focus" => match l {
            "zh-CN" => "专注计时",
            "zh-TW" => "專注計時",
            "en" => "Focus Timer",
            "ja" => "集中タイマー",
            "ko" => "집중 타이머",
            "de" => "Fokus-Timer",
            "fr" => "Minuteur Focus",
            "es" => "Temporizador",
            "ru" => "Таймер фокуса",
            _ => "",
        },
        "plugin.notes" => match l {
            "zh-CN" => "备忘录",
            "zh-TW" => "備忘錄",
            "en" => "Notes",
            "ja" => "メモ",
            "ko" => "메모",
            "de" => "Notizen",
            "fr" => "Notes",
            "es" => "Notas",
            "ru" => "Заметки",
            _ => "",
        },
        "plugin.quicklinks" => match l {
            "zh-CN" => "快捷启动",
            "zh-TW" => "快速啟動",
            "en" => "Quick Links",
            "ja" => "クイック起動",
            "ko" => "빠른 실행",
            "de" => "Schnellstart",
            "fr" => "Lancement rapide",
            "es" => "Accesos directos",
            "ru" => "Быстрый запуск",
            _ => "",
        },
        "plugin.photos" => match l {
            "zh-CN" => "回忆",
            "zh-TW" => "回憶",
            "en" => "Photos",
            "ja" => "フォト",
            "ko" => "추억 사진",
            "de" => "Fotos",
            "fr" => "Photos",
            "es" => "Fotos",
            "ru" => "Фотографии",
            _ => "",
        },
        "plugin.shortcuts" => match l {
            "zh-CN" => "快捷开关",
            "zh-TW" => "快速開關",
            "en" => "Quick Toggles",
            "ja" => "クイック設定",
            "ko" => "빠른 토글",
            "de" => "Schnellschalter",
            "fr" => "Actions rapides",
            "es" => "Ajustes rápidos",
            "ru" => "Быстрые действия",
            _ => "",
        },
        "plugin.reminders" => match l {
            "zh-CN" => "提醒事项",
            "zh-TW" => "提醒事項",
            "en" => "Reminders",
            "ja" => "リマインダー",
            "ko" => "미리 알림",
            "de" => "Erinnerungen",
            "fr" => "Rappels",
            "es" => "Recordatorios",
            "ru" => "Напоминания",
            _ => "",
        },
        "plugin.music" => match l {
            "zh-CN" => "正在播放",
            "zh-TW" => "正在播放",
            "en" => "Now Playing",
            "ja" => "再生中",
            "ko" => "지금 재생 중",
            "de" => "Aktuelle Wiedergabe",
            "fr" => "Lecture en cours",
            "es" => "En reproducción",
            "ru" => "Сейчас играет",
            _ => "",
        },
        "plugin.clipboard" => match l {
            "zh-CN" => "剪切板",
            "zh-TW" => "剪貼簿",
            "en" => "Clipboard",
            "ja" => "クリップボード",
            "ko" => "클립보드",
            "de" => "Zwischenablage",
            "fr" => "Presse-papiers",
            "es" => "Portapapeles",
            "ru" => "Буфер обмена",
            _ => "",
        },
        "plugin.filedrop" => match l {
            "zh-CN" => "局域网快传",
            "zh-TW" => "區域網路快傳",
            "en" => "LAN File Drop",
            "ja" => "LAN ファイル転送",
            "ko" => "LAN 파일 전송",
            "de" => "LAN-Dateiübertragung",
            "fr" => "Transfert LAN",
            "es" => "Envío LAN",
            "ru" => "Передача по LAN",
            _ => "",
        },
        "plugin.capture" => match l {
            "zh-CN" => "截图工具",
            "zh-TW" => "截圖工具",
            "en" => "Screenshot",
            "ja" => "スクリーンショット",
            "ko" => "스크린샷",
            "de" => "Screenshot",
            "fr" => "Capture d'écran",
            "es" => "Captura",
            "ru" => "Снимок экрана",
            _ => "",
        },
        "plugin.calculator" => match l {
            "zh-CN" => "计算器",
            "zh-TW" => "計算機",
            "en" => "Calculator",
            "ja" => "電卓",
            "ko" => "계산기",
            "de" => "Rechner",
            "fr" => "Calculatrice",
            "es" => "Calculadora",
            "ru" => "Калькулятор",
            _ => "",
        },
        "plugin.colorpicker" => match l {
            "zh-CN" => "取色器",
            "zh-TW" => "取色器",
            "en" => "Color Picker",
            "ja" => "カラーピッカー",
            "ko" => "색상 선택기",
            "de" => "Farbwähler",
            "fr" => "Pipette",
            "es" => "Selector de color",
            "ru" => "Пипетка",
            _ => "",
        },
        "plugin.finance" => match l {
            "zh-CN" => "财经速览",
            "zh-TW" => "財經速覽",
            "en" => "Finance",
            "ja" => "金融マーケット",
            "ko" => "금융 시세",
            "de" => "Finanzen",
            "fr" => "Finance",
            "es" => "Finanzas",
            "ru" => "Финансы",
            _ => "",
        },
        "plugin.countdown" => match l {
            "zh-CN" => "倒数日",
            "zh-TW" => "倒數日",
            "en" => "Countdown",
            "ja" => "カウントダウン",
            "ko" => "디데이",
            "de" => "Countdown",
            "fr" => "Compte à rebours",
            "es" => "Cuenta atrás",
            "ru" => "Обратный отсчёт",
            _ => "",
        },
        "plugin.express" => match l {
            "zh-CN" => "快递追踪",
            "zh-TW" => "快遞追蹤",
            "en" => "Package Tracker",
            "ja" => "荷物追跡",
            "ko" => "택배 조회",
            "de" => "Paketverfolgung",
            "fr" => "Suivi de colis",
            "es" => "Rastreo de envíos",
            "ru" => "Отслеживание посылок",
            _ => "",
        },
        "plugin.dailyfeed" => match l {
            "zh-CN" => "今日热榜",
            "zh-TW" => "今日熱榜",
            "en" => "Trending Now",
            "ja" => "トレンドニュース",
            "ko" => "실시간 트렌드",
            "de" => "Trends",
            "fr" => "Tendances",
            "es" => "Tendencias",
            "ru" => "Тренды дня",
            _ => "",
        },
        "plugin.dailyquote" => match l {
            "zh-CN" => "每日一读",
            "zh-TW" => "每日一讀",
            "en" => "Daily Quote",
            "ja" => "今日の一言",
            "ko" => "오늘의 한 줄",
            "de" => "Zitat des Tages",
            "fr" => "Citation du jour",
            "es" => "Cita del día",
            "ru" => "Цитата дня",
            _ => "",
        },
        "plugin.quicktools" => match l {
            "zh-CN" => "极客工具",
            "zh-TW" => "極客工具",
            "en" => "Quick Tools",
            "ja" => "クイックツール",
            "ko" => "퀵 툴즈",
            "de" => "Schnell-Tools",
            "fr" => "Outils rapides",
            "es" => "Herramientas rápidas",
            "ru" => "Инструменты",
            _ => "",
        },
        "plugin.galleryfeed" => match l {
            "zh-CN" => "随机画报",
            "zh-TW" => "隨機畫報",
            "en" => "Daily Gallery",
            "ja" => "ランダム画報",
            "ko" => "랜덤 갤러리",
            "de" => "Zufallsgalerie",
            "fr" => "Galerie du jour",
            "es" => "Galería diaria",
            "ru" => "Галерея дня",
            _ => "",
        },
        "plugin.horoscope" => match l {
            "zh-CN" => "星座运势",
            "zh-TW" => "星座運勢",
            "en" => "Horoscope",
            "ja" => "星座占い",
            "ko" => "별자리 운세",
            "de" => "Horoskop",
            "fr" => "Horoscope",
            "es" => "Horóscopo",
            "ru" => "Гороскоп",
            _ => "",
        },
        _ => "",
    };
    if !translated.is_empty() {
        translated.to_string()
    } else if !fallback.trim().is_empty() {
        fallback.trim().to_string()
    } else {
        plugin_id.to_string()
    }
}

pub fn notification_category_label(category: &str, lang: &str) -> &'static str {
    let l = normalize_language(lang);
    let cat = category.trim().to_ascii_lowercase();
    let plugin_key = match cat.as_str() {
        "appusage" | "plugin.appusage" => return screen_time_name(l),
        "shortcuts" | "plugin.shortcuts" => Some("plugin.shortcuts"),
        "focus" | "plugin.focus" => Some("plugin.focus"),
        "reminder" | "reminders" | "plugin.reminders" => Some("plugin.reminders"),
        "filedrop" | "plugin.filedrop" => Some("plugin.filedrop"),
        "clipboard" | "plugin.clipboard" => Some("plugin.clipboard"),
        "music" | "plugin.music" => Some("plugin.music"),
        "weather" | "plugin.weather" => Some("plugin.weather"),
        "clock" | "plugin.clock" => Some("plugin.clock"),
        "calendar" | "plugin.calendar" => Some("plugin.calendar"),
        "sysmon" | "plugin.sysmon" => Some("plugin.sysmon"),
        "battery" | "plugin.battery" => Some("plugin.battery"),
        "notes" | "plugin.notes" => Some("plugin.notes"),
        "quicklinks" | "plugin.quicklinks" => Some("plugin.quicklinks"),
        "photos" | "plugin.photos" => Some("plugin.photos"),
        "capture" | "plugin.capture" => Some("plugin.capture"),
        "calculator" | "plugin.calculator" => Some("plugin.calculator"),
        "colorpicker" | "plugin.colorpicker" => Some("plugin.colorpicker"),
        "finance" | "plugin.finance" => Some("plugin.finance"),
        "countdown" | "plugin.countdown" => Some("plugin.countdown"),
        "express" | "plugin.express" => Some("plugin.express"),
        "dailyfeed" | "plugin.dailyfeed" => Some("plugin.dailyfeed"),
        "dailyquote" | "plugin.dailyquote" => Some("plugin.dailyquote"),
        "quicktools" | "plugin.quicktools" => Some("plugin.quicktools"),
        "galleryfeed" | "plugin.galleryfeed" => Some("plugin.galleryfeed"),
        "horoscope" | "plugin.horoscope" => Some("plugin.horoscope"),
        _ => None,
    };
    if let Some(pk) = plugin_key {
        return match pk {
            "plugin.shortcuts" => match l { "zh-TW" => "快速開關", "en" => "Quick Toggles", "ja" => "クイック設定", "ko" => "빠른 토글", "de" => "Schnellschalter", "fr" => "Actions rapides", "es" => "Ajustes rápidos", "ru" => "Быстрые действия", _ => "快捷开关" },
            "plugin.focus" => match l { "zh-TW" => "專注計時", "en" => "Focus Timer", "ja" => "集中タイマー", "ko" => "집중 타이머", "de" => "Fokus-Timer", "fr" => "Minuteur Focus", "es" => "Temporizador", "ru" => "Таймер фокуса", _ => "专注计时" },
            "plugin.reminders" => match l { "zh-TW" => "提醒事項", "en" => "Reminders", "ja" => "リマインダー", "ko" => "미리 알림", "de" => "Erinnerungen", "fr" => "Rappels", "es" => "Recordatorios", "ru" => "Напоминания", _ => "提醒事项" },
            "plugin.filedrop" => match l { "zh-TW" => "區域網路快傳", "en" => "LAN File Drop", "ja" => "LAN ファイル転送", "ko" => "LAN 파일 전송", "de" => "LAN-Dateiübertragung", "fr" => "Transfert LAN", "es" => "Envío LAN", "ru" => "Передача по LAN", _ => "局域网快传" },
            "plugin.clipboard" => match l { "zh-TW" => "剪貼簿", "en" => "Clipboard", "ja" => "クリップボード", "ko" => "클립보드", "de" => "Zwischenablage", "fr" => "Presse-papiers", "es" => "Portapapeles", "ru" => "Буфер обмена", _ => "剪切板" },
            "plugin.music" => match l { "zh-TW" => "正在播放", "en" => "Now Playing", "ja" => "再生中", "ko" => "지금 재생 중", "de" => "Aktuelle Wiedergabe", "fr" => "Lecture en cours", "es" => "En reproducción", "ru" => "Сейчас играет", _ => "正在播放" },
            "plugin.weather" => match l { "zh-TW" => "天氣", "en" => "Weather", "ja" => "天気", "ko" => "날씨", "de" => "Wetter", "fr" => "Météo", "es" => "Clima", "ru" => "Погода", _ => "天气" },
            "plugin.clock" => match l { "zh-TW" => "時鐘", "en" => "Clock", "ja" => "時計", "ko" => "시계", "de" => "Uhr", "fr" => "Horloge", "es" => "Reloj", "ru" => "Часы", _ => "时钟" },
            "plugin.calendar" => match l { "zh-TW" => "行事曆", "en" => "Calendar", "ja" => "カレンダー", "ko" => "캘린더", "de" => "Kalender", "fr" => "Calendrier", "es" => "Calendario", "ru" => "Календарь", _ => "日历" },
            "plugin.sysmon" => match l { "zh-TW" => "系統佔用", "en" => "System Monitor", "ja" => "システムモニター", "ko" => "시스템 모니터", "de" => "Systemmonitor", "fr" => "Moniteur système", "es" => "Monitor del sistema", "ru" => "Системный монитор", _ => "系统占用" },
            "plugin.battery" => match l { "zh-TW" => "電量", "en" => "Battery", "ja" => "バッテリー", "ko" => "배터리", "de" => "Akku", "fr" => "Batterie", "es" => "Batería", "ru" => "Батарея", _ => "电量" },
            "plugin.notes" => match l { "zh-TW" => "備忘錄", "en" => "Notes", "ja" => "メモ", "ko" => "메모", "de" => "Notizen", "fr" => "Notes", "es" => "Notas", "ru" => "Заметки", _ => "备忘录" },
            "plugin.quicklinks" => match l { "zh-TW" => "快速啟動", "en" => "Quick Links", "ja" => "クイック起動", "ko" => "빠른 실행", "de" => "Schnellstart", "fr" => "Lancement rapide", "es" => "Accesos directos", "ru" => "Быстрый запуск", _ => "快捷启动" },
            "plugin.photos" => match l { "zh-TW" => "回憶", "en" => "Photos", "ja" => "フォト", "ko" => "추억 사진", "de" => "Fotos", "fr" => "Photos", "es" => "Fotos", "ru" => "Фотографии", _ => "回忆" },
            "plugin.capture" => match l { "zh-TW" => "截圖工具", "en" => "Screenshot", "ja" => "スクリーンショット", "ko" => "스크린샷", "de" => "Screenshot", "fr" => "Capture d'écran", "es" => "Captura", "ru" => "Снимок экрана", _ => "截图工具" },
            "plugin.calculator" => match l { "zh-TW" => "計算機", "en" => "Calculator", "ja" => "電卓", "ko" => "계산기", "de" => "Rechner", "fr" => "Calculatrice", "es" => "Calculadora", "ru" => "Калькулятор", _ => "计算器" },
            "plugin.colorpicker" => match l { "zh-TW" => "取色器", "en" => "Color Picker", "ja" => "カラーピッカー", "ko" => "색상 선택기", "de" => "Farbwähler", "fr" => "Pipette", "es" => "Selector de color", "ru" => "Пипетка", _ => "取色器" },
            "plugin.finance" => match l { "zh-TW" => "財經速覽", "en" => "Finance", "ja" => "金融マーケット", "ko" => "금융 시세", "de" => "Finanzen", "fr" => "Finance", "es" => "Finanzas", "ru" => "Финансы", _ => "财经速览" },
            "plugin.countdown" => match l { "zh-TW" => "倒數日", "en" => "Countdown", "ja" => "カウントダウン", "ko" => "디데이", "de" => "Countdown", "fr" => "Compte à rebours", "es" => "Cuenta atrás", "ru" => "Обратный отсчёт", _ => "倒数日" },
            "plugin.express" => match l { "zh-TW" => "快遞追蹤", "en" => "Package Tracker", "ja" => "荷物追跡", "ko" => "택배 조회", "de" => "Paketverfolgung", "fr" => "Suivi de colis", "es" => "Rastreo de envíos", "ru" => "Отслеживание посылок", _ => "快递追踪" },
            "plugin.dailyfeed" => match l { "zh-TW" => "今日熱榜", "en" => "Trending Now", "ja" => "トレンドニュース", "ko" => "실시간 트렌드", "de" => "Trends", "fr" => "Tendances", "es" => "Tendencias", "ru" => "Тренды дня", _ => "今日热榜" },
            "plugin.dailyquote" => match l { "zh-TW" => "每日一讀", "en" => "Daily Quote", "ja" => "今日の一言", "ko" => "오늘의 한 줄", "de" => "Zitat des Tages", "fr" => "Citation du jour", "es" => "Cita del día", "ru" => "Цитата дня", _ => "每日一读" },
            "plugin.quicktools" => match l { "zh-TW" => "極客工具", "en" => "Quick Tools", "ja" => "クイックツール", "ko" => "퀵 툴즈", "de" => "Schnell-Tools", "fr" => "Outils rapides", "es" => "Herramientas rápidas", "ru" => "Инструменты", _ => "极客工具" },
            "plugin.galleryfeed" => match l { "zh-TW" => "隨機畫報", "en" => "Daily Gallery", "ja" => "ランダム画報", "ko" => "랜덤 갤러리", "de" => "Zufallsgalerie", "fr" => "Galerie du jour", "es" => "Galería diaria", "ru" => "Галерея дня", _ => "随机画报" },
            "plugin.horoscope" => match l { "zh-TW" => "星座運勢", "en" => "Horoscope", "ja" => "星座占い", "ko" => "별자리 운세", "de" => "Horoskop", "fr" => "Horoscope", "es" => "Horóscopo", "ru" => "Гороскоп", _ => "星座运势" },
            _ => "通知提醒",
        };
    }
    match cat.as_str() {
        "update" => match l {
            "zh-TW" => "版本更新",
            "en" => "App Update",
            "ja" => "アップデート",
            "ko" => "버전 업데이트",
            "de" => "App-Update",
            "fr" => "Mise à jour",
            "es" => "Actualización",
            "ru" => "Обновление",
            _ => "版本更新",
        },
        "system" => match l {
            "zh-TW" => "系統通知",
            "en" => "System Notification",
            "ja" => "システム通知",
            "ko" => "시스템 알림",
            "de" => "Systembenachrichtigung",
            "fr" => "Notification système",
            "es" => "Notificación del sistema",
            "ru" => "Системное уведомление",
            _ => "系统通知",
        },
        _ => match l {
            "zh-TW" => "通知提醒",
            "en" => "Notification",
            "ja" => "通知",
            "ko" => "알림",
            "de" => "Benachrichtigung",
            "fr" => "Notification",
            "es" => "Notificación",
            "ru" => "Уведомление",
            _ => "通知提醒",
        },
    }
}

pub fn format_update_detected(lang: &str, ver: &str, auto: bool, ready: bool) -> (String, String) {
    match normalize_language(lang) {
        "zh-TW" => (
            format!("發現新版本 v{ver}"),
            if auto {
                if ready {
                    "安裝套件已就緒，閒置時將自動靜默升級".to_string()
                } else {
                    "正在背景下載，完成後將自動靜默升級".to_string()
                }
            } else {
                "已在背景準備更新，開啟設定即可一鍵升級".to_string()
            },
        ),
        "en" => (
            format!("New version v{ver} available"),
            if auto {
                if ready {
                    "Installer is ready and will update automatically when idle.".to_string()
                } else {
                    "Downloading in the background; will install automatically when ready.".to_string()
                }
            } else {
                "Update is ready in the background. Open Settings to install.".to_string()
            },
        ),
        "ja" => (
            format!("新バージョン v{ver} が利用可能です"),
            if auto {
                if ready {
                    "インストーラーの準備が完了しました。待機時に自動更新されます。".to_string()
                } else {
                    "バックグラウンドでダウンロード中です。完了後に自動更新されます。".to_string()
                }
            } else {
                "アップデートの準備が完了しました。設定から更新できます。".to_string()
            },
        ),
        "ko" => (
            format!("새 버전 v{ver} 발견"),
            if auto {
                if ready {
                    "설치 패키지가 준비되었으며 유휴 시 자동으로 업데이트됩니다.".to_string()
                } else {
                    "백그라운드에서 다운로드 중이며 완료 후 자동으로 업데이트됩니다.".to_string()
                }
            } else {
                "업데이트가 준비되었습니다. 설정에서 바로 설치할 수 있습니다.".to_string()
            },
        ),
        "de" => (
            format!("Neue Version v{ver} verfügbar"),
            if auto {
                if ready {
                    "Installationspaket bereit – wird im Leerlauf automatisch installiert.".to_string()
                } else {
                    "Wird im Hintergrund geladen und danach automatisch installiert.".to_string()
                }
            } else {
                "Update ist bereit. Öffnen Sie die Einstellungen zum Aktualisieren.".to_string()
            },
        ),
        "fr" => (
            format!("Nouvelle version v{ver} disponible"),
            if auto {
                if ready {
                    "Installateur prêt ; mise à jour automatique dès que disponible.".to_string()
                } else {
                    "Téléchargement en arrière-plan ; installation automatique ensuite.".to_string()
                }
            } else {
                "Mise à jour prête. Ouvrez les paramètres pour l'installer.".to_string()
            },
        ),
        "es" => (
            format!("Nueva versión v{ver} disponible"),
            if auto {
                if ready {
                    "Instalador listo; se actualizará automáticamente al estar inactivo.".to_string()
                } else {
                    "Descargando en segundo plano; se instalará automáticamente al terminar.".to_string()
                }
            } else {
                "Actualización lista. Abre Ajustes para instalarla.".to_string()
            },
        ),
        "ru" => (
            format!("Доступна новая версия v{ver}"),
            if auto {
                if ready {
                    "Установщик готов и обновит приложение автоматически.".to_string()
                } else {
                    "Загрузка в фоне; обновление установится автоматически.".to_string()
                }
            } else {
                "Обновление готово. Откройте настройки для установки.".to_string()
            },
        ),
        _ => (
            format!("发现新版本 v{ver}"),
            if auto {
                if ready {
                    "安装包已就绪，空闲时将自动静默升级".to_string()
                } else {
                    "正在后台下载，完成后将自动静默升级".to_string()
                }
            } else {
                "已在后台准备更新，打开设置即可一键升级".to_string()
            },
        ),
    }
}

pub fn format_new_plugins(lang: &str, names: &[String]) -> (String, String) {
    let count = names.len();
    let l = normalize_language(lang);
    let sep = match l {
        "zh-CN" | "zh-TW" | "ja" => "、",
        _ => ", ",
    };
    let shown: Vec<&str> = names.iter().take(4).map(String::as_str).collect();
    let list = shown.join(sep);
    let more = count > 4;
    match l {
        "zh-TW" => (
            format!("上新 {count} 款小元件"),
            if more {
                format!("{list} 等，進入編輯模式即可在元件庫中新增")
            } else {
                format!("{list}，進入編輯模式即可在元件庫中新增")
            },
        ),
        "en" => (
            if count == 1 {
                "1 new widget added".to_string()
            } else {
                format!("{count} new widgets added")
            },
            if more {
                format!("{list}, and more — enter Edit Mode to add them from the Widget Library.")
            } else {
                format!("{list} — enter Edit Mode to add from the Widget Library.")
            },
        ),
        "ja" => (
            format!("新しいウィジェットが {count} 件追加されました"),
            if more {
                format!("{list} ほか。編集モードのウィジェット一覧から追加できます。")
            } else {
                format!("{list}。編集モードのウィジェット一覧から追加できます。")
            },
        ),
        "ko" => (
            format!("새 위젯 {count}종 출시"),
            if more {
                format!("{list} 등 — 편집 모드에서 위젯 라이브러리에 추가하세요.")
            } else {
                format!("{list} — 편집 모드에서 위젯 라이브러리에 추가하세요.")
            },
        ),
        "de" => (
            if count == 1 {
                "1 neues Widget verfügbar".to_string()
            } else {
                format!("{count} neue Widgets verfügbar")
            },
            if more {
                format!("{list} u. a. – im Bearbeitungsmodus über die Bibliothek hinzufügen.")
            } else {
                format!("{list} – im Bearbeitungsmodus über die Bibliothek hinzufügen.")
            },
        ),
        "fr" => (
            if count == 1 {
                "1 nouveau widget disponible".to_string()
            } else {
                format!("{count} nouveaux widgets disponibles")
            },
            if more {
                format!("{list}, etc. — passez en mode édition pour les ajouter.")
            } else {
                format!("{list} — passez en mode édition pour les ajouter.")
            },
        ),
        "es" => (
            if count == 1 {
                "1 nuevo widget disponible".to_string()
            } else {
                format!("{count} nuevos widgets disponibles")
            },
            if more {
                format!("{list} y más — entra en modo edición para añadirlos.")
            } else {
                format!("{list} — entra en modo edición para añadirlos.")
            },
        ),
        "ru" => (
            format!("Добавлено новых виджетов: {count}"),
            if more {
                format!("{list} и др. — добавьте их в режиме редактирования.")
            } else {
                format!("{list} — добавьте их в режиме редактирования.")
            },
        ),
        _ => (
            format!("上新 {count} 款小组件"),
            if more {
                format!("{list} 等，进入编辑模式即可在组件库中添加")
            } else {
                format!("{list}，进入编辑模式即可在组件库中添加")
            },
        ),
    }
}

#[derive(Clone, Copy)]
pub struct CaptureOverlayTexts {
    pub region_hint: &'static str,
    pub color_hint: &'static str,
    pub stop_and_save: &'static str,
    pub done: &'static str,
    pub cancel: &'static str,
    pub overlay_win_title: &'static str,
    pub scroll_win_title: &'static str,
}

pub fn capture_overlay_texts(lang: &str) -> CaptureOverlayTexts {
    match normalize_language(lang) {
        "zh-TW" => CaptureOverlayTexts {
            region_hint: "拖動滑鼠框選區域 · 右鍵 / Esc 取消",
            color_hint: "螢幕取色 · 移動查看放大鏡 · 單擊取色 · Esc / 右鍵取消",
            stop_and_save: "停止並儲存",
            done: "完成",
            cancel: "取消",
            overlay_win_title: "MinusOne 截圖選區",
            scroll_win_title: "MinusOne 捲動截圖選區",
        },
        "en" => CaptureOverlayTexts {
            region_hint: "Drag to select region · Right-click / Esc to cancel",
            color_hint: "Color Picker · Move to inspect · Click to pick · Esc / Right-click to cancel",
            stop_and_save: "Stop & Save",
            done: "Done",
            cancel: "Cancel",
            overlay_win_title: "MinusOne Capture Region",
            scroll_win_title: "MinusOne Scroll Capture",
        },
        "ja" => CaptureOverlayTexts {
            region_hint: "ドラッグで範囲選択・右クリック / Esc でキャンセル",
            color_hint: "画面スポイト・移動で確認・クリックで取得・Esc / 右クリックで取消",
            stop_and_save: "停止して保存",
            done: "完了",
            cancel: "取消",
            overlay_win_title: "MinusOne キャプチャ範囲",
            scroll_win_title: "MinusOne スクロール撮影",
        },
        "ko" => CaptureOverlayTexts {
            region_hint: "드래그하여 영역 선택 · 우클릭 / Esc 취소",
            color_hint: "화면 색상 추출 · 이동하여 확인 · 클릭 선택 · Esc / 우클릭 취소",
            stop_and_save: "중지 및 저장",
            done: "완료",
            cancel: "취소",
            overlay_win_title: "MinusOne 캡처 영역",
            scroll_win_title: "MinusOne 스크롤 캡처",
        },
        "de" => CaptureOverlayTexts {
            region_hint: "Bereich aufziehen · Rechtsklick / Esc zum Abbrechen",
            color_hint: "Farbwähler · Bewegen für Lupe · Klick wählt · Esc / Rechtsklick bricht ab",
            stop_and_save: "Stopp & Speich.",
            done: "Fertig",
            cancel: "Abbrechen",
            overlay_win_title: "MinusOne Aufnahmebereich",
            scroll_win_title: "MinusOne Scroll-Aufnahme",
        },
        "fr" => CaptureOverlayTexts {
            region_hint: "Glisser pour sélectionner · Clic droit / Échap pour annuler",
            color_hint: "Pipette · Déplacer pour zoomer · Cliquer · Échap / Clic droit annuler",
            stop_and_save: "Arrêter & Sauv.",
            done: "Terminer",
            cancel: "Annuler",
            overlay_win_title: "MinusOne Zone de capture",
            scroll_win_title: "MinusOne Capture défilante",
        },
        "es" => CaptureOverlayTexts {
            region_hint: "Arrastra para seleccionar · Clic derecho / Esc para cancelar",
            color_hint: "Pipeta · Mueve para lupa · Clic para elegir · Esc / Clic derecho cancelar",
            stop_and_save: "Parar y guardar",
            done: "Listo",
            cancel: "Cancelar",
            overlay_win_title: "MinusOne Región de captura",
            scroll_win_title: "MinusOne Captura larga",
        },
        "ru" => CaptureOverlayTexts {
            region_hint: "Выделите область · ПКМ / Esc для отмены",
            color_hint: "Пипетка · Наведите · Клик — выбрать · Esc / ПКМ — отмена",
            stop_and_save: "Стоп и сохр.",
            done: "Готово",
            cancel: "Отмена",
            overlay_win_title: "MinusOne Область снимка",
            scroll_win_title: "MinusOne Длинный снимок",
        },
        _ => CaptureOverlayTexts {
            region_hint: "拖动鼠标框选区域 · 右键 / Esc 取消",
            color_hint: "屏幕取色 · 移动查看放大镜 · 单击取色 · Esc / 右键取消",
            stop_and_save: "停止并保存",
            done: "完成",
            cancel: "取消",
            overlay_win_title: "MinusOne 截图选区",
            scroll_win_title: "MinusOne 滚动截屏选区",
        },
    }
}

pub fn format_scroll_capture_status(lang: &str, frames: usize, est_px: usize) -> String {
    match normalize_language(lang) {
        "zh-TW" => format!("自動捲動拼接中 · 已擷取 {frames} 幀 · 約 {est_px} px"),
        "en" => format!("Scrolling & stitching · {frames} frames · ~{est_px} px"),
        "ja" => format!("自動スクロール結合中・{frames} フレーム・約 {est_px} px"),
        "ko" => format!("자동 스크롤 병합 중 · {frames}프레임 · 약 {est_px} px"),
        "de" => format!("Auto-Scroll-Aufnahme · {frames} Bilder · ca. {est_px} px"),
        "fr" => format!("Capture défilante · {frames} images · ~{est_px} px"),
        "es" => format!("Captura larga · {frames} fotogramas · ~{est_px} px"),
        "ru" => format!("Склейка прокрутки · {frames} кадр. · ~{est_px} px"),
        _ => format!("自动滚动拼接中 · 已捕获 {frames} 帧 · 约 {est_px} px"),
    }
}

pub fn format_record_capture_status(lang: &str, secs: f32, frames: usize) -> String {
    match normalize_language(lang) {
        "zh-TW" => format!("錄影中 {secs:.1}s · {frames} 幀 · 點擊停止 / Enter 儲存"),
        "en" => format!("Recording {secs:.1}s · {frames} frames · Stop / Enter to save"),
        "ja" => format!("録画中 {secs:.1}s・{frames} フレーム・停止 / Enter で保存"),
        "ko" => format!("녹화 중 {secs:.1}s · {frames}프레임 · 중지 / Enter 저장"),
        "de" => format!("Aufnahme {secs:.1}s · {frames} Bilder · Stopp / Enter speichert"),
        "fr" => format!("Enregistrement {secs:.1}s · {frames} img · Arrêter / Entrée"),
        "es" => format!("Grabando {secs:.1}s · {frames} fotog. · Parar / Enter guardar"),
        "ru" => format!("Запись {secs:.1}s · {frames} кадр. · Стоп / Enter сохр."),
        _ => format!("录屏中 {secs:.1}s · {frames} 帧 · 点击停止 / Enter 保存"),
    }
}

pub fn default_screenshot_filename(lang: &str) -> &'static str {
    match normalize_language(lang) {
        "zh-TW" => "截圖.png",
        "en" => "Screenshot.png",
        "ja" => "スクリーンショット.png",
        "ko" => "스크린샷.png",
        "de" => "Screenshot.png",
        "fr" => "Capture.png",
        "es" => "Captura.png",
        "ru" => "Снимок.png",
        _ => "截图.png",
    }
}

pub fn clean_memory_title(lang: &str) -> &'static str {
    match normalize_language(lang) {
        "zh-TW" => "清理記憶體",
        "en" => "Clean Memory",
        "ja" => "メモリ解放",
        "ko" => "메모리 정리",
        "de" => "RAM bereinigen",
        "fr" => "Libérer la RAM",
        "es" => "Liberar RAM",
        "ru" => "Очистка ОЗУ",
        _ => "清理内存",
    }
}

pub fn focus_done_fallback(lang: &str) -> (&'static str, &'static str) {
    match normalize_language(lang) {
        "zh-TW" => ("專注計時", "計時已完成"),
        "en" => ("Focus Timer", "Timer finished"),
        "ja" => ("集中タイマー", "タイマーが終了しました"),
        "ko" => ("집중 타이머", "타이머가 완료되었습니다"),
        "de" => ("Fokus-Timer", "Timer abgelaufen"),
        "fr" => ("Minuteur Focus", "Minuteur terminé"),
        "es" => ("Temporizador", "Temporizador finalizado"),
        "ru" => ("Таймер фокуса", "Таймер завершён"),
        _ => ("专注计时", "计时已完成"),
    }
}

pub fn file_drop_pick_dir_title(lang: &str) -> &'static str {
    match normalize_language(lang) {
        "zh-TW" => "選擇區域網路快傳檔案接收目錄",
        "en" => "Select LAN File Drop receive folder",
        "ja" => "LAN ファイル転送の保存先フォルダを選択",
        "ko" => "LAN 파일 전송 수신 폴더 선택",
        "de" => "Empfangsordner für LAN-Dateiübertragung wählen",
        "fr" => "Choisir le dossier de réception LAN",
        "es" => "Seleccionar carpeta de recepción LAN",
        "ru" => "Выберите папку для приёма файлов по LAN",
        _ => "选择局域网快传文件接收目录",
    }
}

pub fn file_drop_send_files_title(lang: &str) -> &'static str {
    match normalize_language(lang) {
        "zh-TW" => "選擇要傳送給區域網路裝置的檔案",
        "en" => "Select files to send to LAN device",
        "ja" => "LAN 機器へ送信するファイルを選択",
        "ko" => "LAN 기기로 보낼 파일 선택",
        "de" => "Dateien für LAN-Gerät auswählen",
        "fr" => "Choisir les fichiers à envoyer sur le LAN",
        "es" => "Seleccionar archivos para enviar por LAN",
        "ru" => "Выберите файлы для отправки по LAN",
        _ => "选择要发送给局域网设备的文件",
    }
}

pub fn quick_link_dialog_texts(lang: &str) -> (&'static str, &'static str, &'static str, &'static str) {
    match normalize_language(lang) {
        "zh-TW" => ("選擇快速啟動程式或捷徑", "應用程式與捷徑", "所有檔案", "快速啟動"),
        "en" => ("Select app or shortcut", "Apps & Shortcuts", "All Files", "Quick Link"),
        "ja" => ("アプリまたはショートカットを選択", "アプリとショートカット", "すべてのファイル", "クイック起動"),
        "ko" => ("프로그램 또는 바로가기 선택", "앱 및 바로가기", "모든 파일", "빠른 실행"),
        "de" => ("App oder Verknüpfung wählen", "Apps & Verknüpfungen", "Alle Dateien", "Schnellstart"),
        "fr" => ("Choisir une application ou un raccourci", "Applications et raccourcis", "Tous les fichiers", "Raccourci"),
        "es" => ("Seleccionar aplicación o acceso directo", "Aplicaciones y accesos", "Todos los archivos", "Acceso directo"),
        "ru" => ("Выберите программу или ярлык", "Программы и ярлыки", "Все файлы", "Быстрый запуск"),
        _ => ("选择快捷启动程序或快捷方式", "应用程序与快捷方式", "所有文件", "快捷启动"),
    }
}

pub fn photo_files_dialog_texts(lang: &str) -> (&'static str, &'static str) {
    match normalize_language(lang) {
        "zh-TW" => ("選擇回憶相簿照片", "圖片檔案"),
        "en" => ("Select photos for gallery", "Image Files"),
        "ja" => ("アルバムの写真を選択", "画像ファイル"),
        "ko" => ("앨범 사진 선택", "이미지 파일"),
        "de" => ("Fotos für Galerie auswählen", "Bilddateien"),
        "fr" => ("Sélectionner des photos", "Fichiers image"),
        "es" => ("Seleccionar fotos", "Archivos de imagen"),
        "ru" => ("Выберите фотографии", "Изображения"),
        _ => ("选择回忆相册照片", "图片文件"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn screen_time_labels_match() {
        for lang in ["zh-CN", "zh-TW", "en", "ja", "ko", "de", "fr", "es", "ru"] {
            let name = plugin_display_name("plugin.appusage", "", lang);
            assert!(!name.is_empty());
            assert_eq!(name, notification_category_label("appusage", lang));
            assert_eq!(name, notification_category_label("plugin.appusage", lang));
        }
    }

    fn has_cjk(s: &str) -> bool {
        s.chars().any(|c| ('\u{4e00}'..='\u{9fff}').contains(&c))
    }

    #[test]
    fn normalize_language_handles_all_supported_and_aliases() {
        assert_eq!(normalize_language(""), "zh-CN");
        assert_eq!(normalize_language("zh-CN"), "zh-CN");
        assert_eq!(normalize_language("zh_Hans"), "zh-CN");
        assert_eq!(normalize_language("zh-TW"), "zh-TW");
        assert_eq!(normalize_language("zh_HK"), "zh-TW");
        assert_eq!(normalize_language("en-US"), "en");
        assert_eq!(normalize_language("JA-jp"), "ja");
        assert_eq!(normalize_language("ko_KR"), "ko");
        assert_eq!(normalize_language("de-DE"), "de");
        assert_eq!(normalize_language("fr-FR"), "fr");
        assert_eq!(normalize_language("es-MX"), "es");
        assert_eq!(normalize_language("ru-RU"), "ru");
        assert_eq!(normalize_language("unknown-xx"), "zh-CN");
    }

    #[test]
    fn tray_and_titles_non_empty_for_all_languages() {
        for lang in SUPPORTED_LANGUAGES {
            let t = tray_texts(lang);
            assert!(!t.toggle.is_empty());
            assert!(!t.edit.is_empty());
            assert!(!t.settings.is_empty());
            assert!(!t.log.is_empty());
            assert!(!t.quit.is_empty());
            assert!(!t.tooltip.is_empty());
            assert!(!settings_window_title(lang).is_empty());
            assert!(!capture_editor_title(lang).is_empty());
            assert!(!capture_pin_title(lang).is_empty());
            let (ut, ub) = format_update_detected(lang, "1.0.2", true, false);
            assert!(ut.contains("1.0.2"));
            assert!(!ub.is_empty());
            let (pt, pb) = format_new_plugins(lang, &["Finance".to_string(), "Countdown".to_string()]);
            assert!(!pt.is_empty());
            assert!(pb.contains("Finance"));
        }
    }

    #[test]
    fn overlay_and_dialog_helpers_cover_all_languages_without_cjk_leaks() {
        for lang in SUPPORTED_LANGUAGES {
            let ov = capture_overlay_texts(lang);
            let sc = format_scroll_capture_status(lang, 3, 1280);
            let rc = format_record_capture_status(lang, 4.5, 40);
            let fnm = default_screenshot_filename(lang);
            let cmt = clean_memory_title(lang);
            let (ft, fb) = focus_done_fallback(lang);
            let fd_dir = file_drop_pick_dir_title(lang);
            let fd_send = file_drop_send_files_title(lang);
            let (ql_t, ql_a, ql_all, ql_def) = quick_link_dialog_texts(lang);
            let (ph_t, ph_f) = photo_files_dialog_texts(lang);

            let items = [
                ov.region_hint, ov.color_hint, ov.stop_and_save, ov.done, ov.cancel,
                ov.overlay_win_title, ov.scroll_win_title, sc.as_str(), rc.as_str(),
                fnm, cmt, ft, fb, fd_dir, fd_send, ql_t, ql_a, ql_all, ql_def, ph_t, ph_f,
            ];
            for item in items {
                assert!(!item.is_empty(), "empty text for {lang}");
                if !matches!(lang, "zh-CN" | "zh-TW" | "ja") {
                    assert!(!has_cjk(item), "unexpected CJK in {lang}: {item}");
                }
            }
        }
    }
}
