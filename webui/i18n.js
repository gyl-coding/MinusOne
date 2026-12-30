// Shared Zero-Dependency Frontend i18n Engine for MinusOne
// Default language: zh-CN (zero MutationObserver overhead; lossless WeakMap restoration)

export const DEFAULT_LANGUAGE = "zh-CN";

export const SUPPORTED_LANGUAGES = [
  { code: "zh-CN", label: "简体中文" },
  { code: "zh-TW", label: "繁體中文" },
  { code: "en", label: "English" },
  { code: "ja", label: "日本語" },
  { code: "ko", label: "한국어" },
  { code: "de", label: "Deutsch" },
  { code: "fr", label: "Français" },
  { code: "es", label: "Español" },
  { code: "ru", label: "Русский" },
];

const LANG_INDEX = {
  "zh-TW": 0,
  en: 1,
  ja: 2,
  ko: 3,
  de: 4,
  fr: 5,
  es: 6,
  ru: 7,
};

export function normalizeLanguage(raw) {
  if (!raw || typeof raw !== "string") return DEFAULT_LANGUAGE;
  const s = raw.trim().toLowerCase().replace(/_/g, "-");
  if (!s) return DEFAULT_LANGUAGE;
  if (s === "zh-cn" || s === "zh-hans" || s === "zh-sg" || s === "zh" || s === "chs") return "zh-CN";
  if (s === "zh-tw" || s === "zh-hant" || s === "zh-hk" || s === "zh-mo" || s === "cht") return "zh-TW";
  if (s.startsWith("zh-tw") || s.startsWith("zh-hk") || s.startsWith("zh-hant")) return "zh-TW";
  if (s.startsWith("zh")) return "zh-CN";
  if (s.startsWith("en")) return "en";
  if (s.startsWith("ja") || s === "jp") return "ja";
  if (s.startsWith("ko") || s === "kr") return "ko";
  if (s.startsWith("de")) return "de";
  if (s.startsWith("fr")) return "fr";
  if (s.startsWith("es")) return "es";
  if (s.startsWith("ru")) return "ru";
  return DEFAULT_LANGUAGE;
}

let currentLang = DEFAULT_LANGUAGE;
const listeners = new Set();

export function getLanguage() {
  return currentLang;
}

export function onLanguageChange(fn) {
  if (typeof fn === "function") listeners.add(fn);
  return () => listeners.delete(fn);
}

// ---------- 25 Built-in Plugins Metadata (name + description in 9 languages) ----------
// Tuple order: [zh-TW, en, ja, ko, de, fr, es, ru]
const PLUGIN_NAMES = {
  "plugin.appusage": ["螢幕使用時間", "Screen Time", "スクリーンタイム", "스크린 타임", "Bildschirmzeit", "Temps d’écran", "Tiempo de pantalla", "Экранное время"],
  "plugin.clock": ["時鐘", "Clock", "時計", "시계", "Uhr", "Horloge", "Reloj", "Часы"],
  "plugin.weather": ["天氣", "Weather", "天気", "날씨", "Wetter", "Météo", "Clima", "Погода"],
  "plugin.sysmon": ["系統佔用", "System Monitor", "システムモニター", "시스템 모니터", "Systemmonitor", "Moniteur système", "Monitor del sistema", "Системный монитор"],
  "plugin.calendar": ["行事曆", "Calendar", "カレンダー", "캘린더", "Kalender", "Calendrier", "Calendario", "Календарь"],
  "plugin.battery": ["電量", "Battery", "バッテリー", "배터리", "Akku", "Batterie", "Batería", "Батарея"],
  "plugin.focus": ["專注計時", "Focus Timer", "集中タイマー", "집중 타이머", "Fokus-Timer", "Minuteur Focus", "Temporizador", "Таймер фокуса"],
  "plugin.notes": ["備忘錄", "Notes", "メモ", "메모", "Notizen", "Notes", "Notas", "Заметки"],
  "plugin.quicklinks": ["快速啟動", "Quick Links", "クイック起動", "빠른 실행", "Schnellstart", "Lancement rapide", "Accesos directos", "Быстрый запуск"],
  "plugin.photos": ["回憶", "Photos", "フォト", "추억 사진", "Fotos", "Photos", "Fotos", "Фотографии"],
  "plugin.shortcuts": ["快速開關", "Quick Toggles", "クイック設定", "빠른 토글", "Schnellschalter", "Actions rapides", "Ajustes rápidos", "Быстрые действия"],
  "plugin.reminders": ["提醒事項", "Reminders", "リマインダー", "미리 알림", "Erinnerungen", "Rappels", "Recordatorios", "Напоминания"],
  "plugin.music": ["正在播放", "Now Playing", "再生中", "지금 재생 중", "Aktuelle Wiedergabe", "Lecture en cours", "En reproducción", "Сейчас играет"],
  "plugin.clipboard": ["剪貼簿", "Clipboard", "クリップボード", "클립보드", "Zwischenablage", "Presse-papiers", "Portapapeles", "Буфер обмена"],
  "plugin.filedrop": ["區域網路快傳", "LAN File Drop", "LAN ファイル転送", "LAN 파일 전송", "LAN-Dateiübertragung", "Transfert LAN", "Envío LAN", "Передача по LAN"],
  "plugin.capture": ["截圖工具", "Screenshot", "スクリーンショット", "스크린샷", "Screenshot", "Capture d'écran", "Captura", "Снимок экрана"],
  "plugin.calculator": ["計算機", "Calculator", "電卓", "계산기", "Rechner", "Calculatrice", "Calculadora", "Калькулятор"],
  "plugin.colorpicker": ["取色器", "Color Picker", "カラーピッカー", "색상 선택기", "Farbwähler", "Pipette", "Selector de color", "Пипетка"],
  "plugin.finance": ["財經速覽", "Finance", "金融マーケット", "금융 시세", "Finanzen", "Finance", "Finanzas", "Финансы"],
  "plugin.countdown": ["倒數日", "Countdown", "カウントダウン", "디데이", "Countdown", "Compte à rebours", "Cuenta atrás", "Обратный отсчёт"],
  "plugin.express": ["快遞追蹤", "Package Tracker", "荷物追跡", "택배 조회", "Paketverfolgung", "Suivi de colis", "Rastreo de envíos", "Отслеживание посылок"],
  "plugin.dailyfeed": ["今日熱榜", "Trending Now", "トレンドニュース", "실시간 트렌드", "Trends", "Tendances", "Tendencias", "Тренды дня"],
  "plugin.dailyquote": ["每日一讀", "Daily Quote", "今日の一言", "오늘의 한 줄", "Zitat des Tages", "Citation du jour", "Cita del día", "Цитата дня"],
  "plugin.quicktools": ["極客工具", "Quick Tools", "クイックツール", "퀵 툴즈", "Schnell-Tools", "Outils rapides", "Herramientas rápidas", "Инструменты"],
  "plugin.galleryfeed": ["隨機畫報", "Daily Gallery", "ランダム画報", "랜덤 갤러리", "Zufallsgalerie", "Galerie du jour", "Galería diaria", "Галерея дня"],
  "plugin.horoscope": ["星座運勢", "Horoscope", "星座占い", "별자리 운세", "Horoskop", "Horoscope", "Horóscopo", "Гороскоп"],
};

const PLUGIN_DESCS = {
  "plugin.appusage": [
    "查看今日使用時間、螢幕亮起時間和 App 排名。收合後繼續統計，螢幕關閉時暫停。點選色環設定背景播放、通話和忽略的 App。",
    "See today’s usage, screen-on time and top apps. Tracking continues when collapsed and pauses when the screen turns off. Click the ring to configure playback, calls and excluded apps.",
    "今日の使用時間、画面点灯時間、アプリ別の順位を表示します。折りたたんでも計測を続け、消灯時に一時停止します。リングをクリックしてバックグラウンド再生、通話、除外アプリを設定できます。",
    "오늘의 사용 시간, 화면 켜짐 시간, 앱 순위를 확인하세요. 접어도 측정하며 화면이 꺼지면 일시 중지합니다. 링을 클릭해 백그라운드 재생, 통화 및 제외할 앱을 설정하세요.",
    "Zeigt die heutige Nutzung, die Zeit mit eingeschaltetem Bildschirm und die meistgenutzten Apps. Die Erfassung läuft eingeklappt weiter und pausiert bei ausgeschaltetem Bildschirm. Über den Ring lassen sich Wiedergabe, Anrufe und Ausnahmen einstellen.",
    "Consultez l’utilisation du jour, le temps d’écran allumé et les apps les plus utilisées. Le suivi continue en mode réduit et s’arrête quand l’écran s’éteint. Cliquez sur l’anneau pour régler la lecture, les appels et les exclusions.",
    "Consulta el uso de hoy, el tiempo de pantalla encendida y las apps más usadas. El registro continúa al contraer el widget y se pausa al apagarse la pantalla. Pulsa el anillo para configurar la reproducción, las llamadas y las exclusiones.",
    "Время использования за сегодня, время работы экрана и рейтинг приложений. Учёт продолжается при сворачивании и приостанавливается при выключении экрана. Нажмите на кольцо, чтобы настроить воспроизведение, звонки и исключения."
  ],
  "plugin.clock": [
    "即時數字與錶盤雙模時鐘，內建農曆節氣、多時區世界時鐘與碼錶",
    "Digital & analog clock with world time zones, lunar calendar, and stopwatch.",
    "デジタル・アナログ時計、世界時計、ストップウォッチを搭載。",
    "디지털/아날로그 시계, 세계 시간 및 스톱워치를 지원합니다.",
    "Digital- & Analoguhr mit Weltzeitzonen und Stoppuhr.",
    "Horloge numérique/analogique avec fuseaux horaires et chronomètre.",
    "Reloj digital y analógico con zonas horarias y cronómetro.",
    "Цифровые и аналоговые часы, мировое время и секундомер.",
  ],
  "plugin.weather": [
    "即時天氣與逐時、未來五日溫度預報，支援新增多個城市並在卡片上切換",
    "Live weather with hourly and five-day forecasts. Save multiple cities and switch between them on the widget.",
    "現在の天気、時間別・5日間予報、都市検索に対応。",
    "실시간 날씨, 시간별·5일 예보 및 도시 검색을 지원합니다.",
    "Aktuelles Wetter mit stündlicher & 5-Tage-Vorhersage und Stadtsuche.",
    "Météo en direct avec prévisions horaires, sur 5 jours et recherche de ville.",
    "Clima en vivo con pronóstico por hora, de 5 días y búsqueda de ciudad.",
    "Погода в реальном времени, почасовой и 5-дневный прогноз, поиск города.",
  ],
  "plugin.sysmon": [
    "零核心驅動監控 CPU、GPU、記憶體、磁碟佔用與即時網路磁碟讀寫速率",
    "Zero-driver CPU, GPU, RAM, disk usage, and live network/disk I/O telemetry.",
    "ドライバー不要で CPU・GPU・メモリ・ディスク・通信速度を監視。",
    "드라이버 없이 CPU, GPU, 메모리, 디스크 및 네트워크 속도를 모니터링합니다.",
    "Treiberlose Überwachung von CPU, GPU, RAM, Datenträger und Netzwerk.",
    "Suivi CPU, GPU, RAM, disque et réseau sans pilote noyau.",
    "Monitor de CPU, GPU, RAM, disco y red sin controladores de núcleo.",
    "Мониторинг CPU, GPU, ОЗУ, диска и сети без драйверов ядра.",
  ],
  "plugin.calendar": [
    "當月迷你行事曆與今日高亮，內建農曆、節氣、法定節假日休班標記與 .ics 訂閱",
    "Mini monthly calendar with holidays, solar terms, and .ics subscription.",
    "月間ミニカレンダー、祝日表示、.ics 購読に対応。",
    "월간 미니 캘린더, 공휴일 표시 및 .ics 구독을 지원합니다.",
    "Mini-Monatskalender mit Feiertagen und .ics-Abonnements.",
    "Mini-calendrier mensuel avec jours fériés et abonnements .ics.",
    "Mini calendario mensual con festivos y suscripciones .ics.",
    "Мини-календарь на месяц с праздниками и подписками .ics.",
  ],
  "plugin.battery": [
    "本機電源與已連線藍牙外設電量環形監控，支援多裝置翻頁切換",
    "Ring battery monitor for your PC and connected Bluetooth peripherals.",
    "PC 本体と Bluetooth デバイスのバッテリー残量をリング表示。",
    "PC 및 연결된 블루투스 기기의 배터리를 링 형태로 모니터링합니다.",
    "Ring-Akkuanzeige für PC und verbundene Bluetooth-Geräte.",
    "Suivi circulaire de la batterie du PC et des périphériques Bluetooth.",
    "Monitor circular de batería para el PC y dispositivos Bluetooth.",
    "Кольцевой индикатор заряда ПК и Bluetooth-устройств.",
  ],
  "plugin.focus": [
    "番茄專注計時器，左鍵開始或暫停，右鍵顯示設定和重設按鈕，支援多輪循環與到期通知",
    "Interactive Pomodoro focus timer with cycles and completion notifications.",
    "ポモドーロ集中タイマー。サイクル管理と終了通知に対応。",
    "반복 라운드와 완료 알림을 지원하는 포모도로 집중 타이머입니다.",
    "Interaktiver Pomodoro-Timer mit Runden und Benachrichtigungen.",
    "Minuteur Pomodoro interactif avec cycles et notifications.",
    "Temporizador Pomodoro interactivo con rondas y notificaciones.",
    "Интерактивный таймер Помодоро с циклами и уведомлениями.",
  ],
  "plugin.notes": [
    "輕量桌面便箋，輸入內容自動防抖儲存至本機獨立設定",
    "Lightweight desktop sticky notes with automatic local persistence.",
    "入力内容を自動でローカル保存する軽量デスクトップメモ。",
    "입력 내용이 로컬에 자동 저장되는 가벼운 데스크톱 메모입니다.",
    "Leichte Desktop-Notizen mit automatischer lokaler Speicherung.",
    "Notes légères enregistrées automatiquement en local.",
    "Notas ligeras con guardado local automático.",
    "Лёгкие заметки с автоматическим локальным сохранением.",
  ],
  "plugin.quicklinks": [
    "一鍵開啟終端機、檔案總管、計算機與記事本",
    "One-click launcher for Terminal, Explorer, Calculator, and Notepad.",
    "ターミナル・エクスプローラー・電卓・メモ帳をワンクリック起動。",
    "터미널, 탐색기, 계산기, 메모장을 한 번에 실행합니다.",
    "Ein-Klick-Start für Terminal, Explorer, Rechner und Editor.",
    "Lancement en un clic du Terminal, Explorateur, Calculatrice et Bloc-notes.",
    "Acceso en un clic a Terminal, Explorador, Calculadora y Bloc de notas.",
    "Быстрый запуск Терминала, Проводника, Калькулятора и Блокнота.",
  ],
  "plugin.photos": [
    "讀取「圖片\\MinusOne」裡的照片鋪成回憶牆（無照片時展示柔和藝術漸層）",
    "Displays photos from Pictures\\MinusOne as a memory wall.",
    "「ピクチャ\\MinusOne」の写真をフォトフレーム表示。",
    "사진\\MinusOne 폴더의 사진을 추억 사진첩으로 표시합니다.",
    "Zeigt Fotos aus Bilder\\MinusOne als Fotowand an.",
    "Affiche les photos de Images\\MinusOne en cadre photo.",
    "Muestra tus fotos de Imágenes\\MinusOne en un muro de recuerdos.",
    "Показывает фотографии из папки Изображения\\MinusOne.",
  ],
  "plugin.shortcuts": [
    "Wi-Fi、藍牙、顯示亮度與勿擾專注設定快速入口（Wi-Fi 即時高亮）",
    "Quick access to Wi-Fi, Bluetooth, Brightness, and Focus Assist.",
    "Wi-Fi・Bluetooth・明るさ・集中モードへ素早くアクセス。",
    "Wi-Fi, 블루투스, 밝기 및 집중 지원 설정에 빠르게 접근합니다.",
    "Schnellzugriff auf WLAN, Bluetooth, Helligkeit und Fokus.",
    "Accès rapide au Wi-Fi, Bluetooth, luminosité et assistant de concentration.",
    "Acceso rápido a Wi-Fi, Bluetooth, brillo y asistente de concentración.",
    "Быстрый доступ к Wi-Fi, Bluetooth, яркости и фокусировке.",
  ],
  "plugin.reminders": [
    "隨手待辦清單，點擊即可勾選完成（狀態本機自動儲存）",
    "Quick to-do checklist with one-click completion and local auto-save.",
    "ワンクリックで完了チェックできるローカル保存型 ToDo リスト。",
    "클릭 한 번으로 완료 체크하고 로컬에 저장하는 할 일 목록입니다.",
    "Schnelle Aufgabenliste mit Ein-Klick-Abhaken und lokaler Speicherung.",
    "Liste de tâches rapide avec sauvegarde locale automatique.",
    "Lista de tareas rápida con guardado local automático.",
    "Быстрый список дел с автосохранением на устройстве.",
  ],
  "plugin.music": [
    "聯動 Windows 系統媒體控制，支援真實專輯封面、公開 LRC 同步歌詞與多音源播放記錄",
    "Windows media controls with album art, synced LRC lyrics, and playback history.",
    "Windows メディア連携、ジャケット表示、同期歌詞、再生履歴に対応。",
    "Windows 미디어 제어, 앨범 커버, 동기화 가사 및 재생 기록을 지원합니다.",
    "Windows-Mediensteuerung mit Cover, synchronisierten Texten und Verlauf.",
    "Contrôle média Windows avec pochette, paroles synchronisées et historique.",
    "Control multimedia de Windows con carátula, letras sincronizadas e historial.",
    "Управление медиа Windows с обложкой, синхронными текстами и историей.",
  ],
  "plugin.clipboard": [
    "零鉤子監聽系統剪貼簿歷史（文字/圖片/檔案），本機獨立儲存最近 50 條記錄",
    "Hook-free clipboard history (text/images/files), up to 50 local items.",
    "テキスト・画像・ファイルのクリップボード履歴を最大 50 件ローカル保存。",
    "텍스트/이미지/파일 클립보드 기록을 최대 50개까지 로컬에 저장합니다.",
    "Zwischenablageverlauf (Text/Bilder/Dateien), bis zu 50 lokale Einträge.",
    "Historique du presse-papiers (texte/images/fichiers), jusqu'à 50 éléments.",
    "Historial del portapapeles (texto/imágenes/archivos), hasta 50 elementos.",
    "История буфера обмена (текст/изображения/файлы), до 50 записей.",
  ],
  "plugin.filedrop": [
    "相容 LocalSend 開放協定與手機瀏覽器免安裝直傳，支援自訂接收目錄（純區域網路）",
    "LocalSend-compatible & browser LAN file transfer with custom save folder.",
    "LocalSend 互換＆スマホブラウザ対応の LAN ファイル転送。",
    "LocalSend 호환 및 모바일 브라우저 LAN 파일 전송을 지원합니다.",
    "LocalSend-kompatible LAN-Dateiübertragung auch per Smartphone-Browser.",
    "Transfert de fichiers LAN compatible LocalSend et navigateur mobile.",
    "Transferencia LAN compatible con LocalSend y navegador móvil.",
    "Передача файлов по LAN с поддержкой LocalSend и браузера телефона.",
  ],
  "plugin.capture": [
    "區域/全螢幕截圖、自動捲動長截圖拼接、標註、複製、儲存、固定貼圖與本機 GIF 錄影",
    "Region/fullscreen & scrolling capture, annotation, pin to desktop, and GIF recording.",
    "範囲・全画面・スクロール撮影、注釈、ピン留め、GIF 録画に対応。",
    "영역/전체/스크롤 캡처, 주석, 화면 고정 및 GIF 녹화를 지원합니다.",
    "Bereichs-, Vollbild- & Scroll-Screenshots, Bearbeitung, Anheften und GIF-Aufnahme.",
    "Capture de zone/plein écran/défilement, annotation, épinglage et GIF.",
    "Captura de zona/pantalla/desplazamiento, anotación, fijado y grabación GIF.",
    "Снимки области/экрана/прокрутки, аннотации, закрепление и запись GIF.",
  ],
  "plugin.calculator": [
    "輕量桌面計算機，支援四則運算、括號、百分號、鍵盤輸入與歷史記錄",
    "Lightweight calculator with parentheses, percentages, keyboard input, and history.",
    "四則演算・括弧・パーセント・キーボード入力・履歴対応の軽量電卓。",
    "사칙연산, 괄호, 백분율, 키보드 입력 및 기록을 지원하는 계산기입니다.",
    "Leichter Rechner mit Klammern, Prozent, Tastatureingabe und Verlauf.",
    "Calculatrice légère avec parenthèses, pourcentages, clavier et historique.",
    "Calculadora ligera con paréntesis, porcentajes, teclado e historial.",
    "Лёгкий калькулятор со скобками, процентами, клавиатурой и историей.",
  ],
  "plugin.colorpicker": [
    "螢幕像素取色（放大鏡預覽），顯示 HEX/RGB 一鍵複製並保留最近色卡",
    "Screen pixel eyedropper with magnifier, HEX/RGB copy, and recent swatches.",
    "拡大鏡付きスポイト。HEX/RGB ワンクリックコピーと履歴色見本を保存。",
    "돋보기 미리보기, HEX/RGB 복사 및 최근 색상 팔레트를 지원합니다.",
    "Bildschirm-Pipette mit Lupe, HEX/RGB-Kopie und Farbverlauf.",
    "Pipette avec loupe, copie HEX/RGB et nuancier récent.",
    "Cuentagotas con lupa, copia HEX/RGB y paleta reciente.",
    "Экранная пипетка с лупой, копированием HEX/RGB и историей цветов.",
  ],
  "plugin.finance": [
    "A股自選行情、即時匯率換算與分省今日油價三合一，HTTPS 公開源定時快取",
    "Stock watchlist, live currency converter, and daily fuel prices in one widget.",
    "株価ウォッチ・為替換算・ガソリン価格をまとめた金融ウィジェット。",
    "주식 관심종목, 실시간 환율 계산기 및 유가 정보를 한눈에 확인합니다.",
    "Aktien-Watchlist, Währungsrechner und Kraftstoffpreise in einem Widget.",
    "Suivi boursier, convertisseur de devises et prix du carburant.",
    "Bolsa, conversor de divisas y precios de combustible en un solo widget.",
    "Акции, конвертер валют и цены на топливо в одном виджете.",
  ],
  "plugin.countdown": [
    "重要紀念日與目標日倒數計時，支援每年重複、進度視覺化與到期全域通知",
    "Countdowns for milestones & anniversaries with yearly repeat and reminders.",
    "記念日や目標日までのカウントダウン。毎年繰り返しと通知に対応。",
    "기념일과 목표일 디데이 카운트다운, 매년 반복 및 알림을 지원합니다.",
    "Countdowns für Jahrestage & Ziele mit jährlicher Wiederholung.",
    "Comptes à rebours pour événements avec répétition annuelle et alertes.",
    "Cuentas atrás para fechas importantes con repetición anual y avisos.",
    "Обратный отсчёт до важных дат с ежегодным повтором и уведомлениями.",
  ],
  "plugin.express": [
    "主流快遞單號自動辨識、多包裹物流狀態時間軸管理與一鍵直達官方查詢",
    "Multi-parcel tracking manager with carrier auto-detection and quick lookup.",
    "配送業者の自動判別と複数荷物の追跡管理に対応。",
    "택배사 자동 인식 및 다중 배송 추적 관리를 지원합니다.",
    "Paketverfolgung mit automatischer Paketdienst-Erkennung.",
    "Suivi multi-colis avec détection automatique du transporteur.",
    "Gestor de envíos con detección automática de mensajería.",
    "Отслеживание посылок с автоопределением службы доставки.",
  ],
  "plugin.dailyfeed": [
    "微博、知乎、B站、IT之家、百度熱搜與歷史上的今天。",
    "Trending topics from Weibo, Zhihu, Bilibili, IT Home and Baidu, plus Today in History.",
    "Weibo、知乎、Bilibili、IT之家、百度のトレンドと今日は何の日。",
    "웨이보, 즈후, 빌리빌리, IT之家, 바이두의 인기 주제와 역사 속 오늘.",
    "Trends von Weibo, Zhihu, Bilibili, IT Home und Baidu sowie Heute in der Geschichte.",
    "Tendances de Weibo, Zhihu, Bilibili, IT Home et Baidu et événements du jour dans l’histoire.",
    "Tendencias de Weibo, Zhihu, Bilibili, IT Home y Baidu y efemérides de hoy.",
    "Тренды Weibo, Zhihu, Bilibili, IT Home и Baidu и этот день в истории.",
  ],
  "plugin.dailyquote": [
    "每日古詩詞、一言金句與精選成語詞典，書籤式雅致排版，支援一鍵複製",
    "Daily poetry, inspiring quotes, and curated idioms with one-click copy.",
    "毎日の名言・漢詩・四字熟語を美しいカードで表示しワンクリックコピー。",
    "매일의 명언, 고시 및 사자성어를 깔끔한 카드로 제공합니다.",
    "Tägliche Zitate, Gedichte und Redewendungen zum Kopieren.",
    "Citations, poèmes et expressions du jour copiables en un clic.",
    "Citas, poemas y modismos diarios con copia en un clic.",
    "Ежедневные цитаты, стихи и идиомы с копированием в один клик.",
  ],
  "plugin.quicktools": [
    "離線強密碼產生、純前端零依賴 SVG 二維碼、簡繁/編碼/中英翻譯與公網 IP 短鏈速查",
    "Offline password generator, SVG QR code, text/encoding/translate, and IP/short-URL.",
    "パスワード生成、SVG QRコード、変換・翻訳、IP・短縮URLツール。",
    "강력한 비밀번호 생성, SVG QR 코드, 인코딩/번역 및 IP/단축 URL 도구입니다.",
    "Passwortgenerator, SVG-QR-Code, Text/Encoding/Übersetzer und IP/Kurz-URL.",
    "Générateur de mots de passe, QR code SVG, encodage/traduction et IP/URL courte.",
    "Generador de contraseñas, código QR SVG, codificación/traducción e IP.",
    "Генератор паролей, SVG QR-код, кодирование/перевод и IP/короткие ссылки.",
  ],
  "plugin.galleryfeed": [
    "必應每日高畫質桌布、精選風光攝影、治癒貓咪萌犬與插畫相框",
    "Bing daily wallpaper, curated landscapes, cute pets, and illustration gallery.",
    "Bing 今日の壁紙、風景写真、癒やしペット、イラストギャラリー。",
    "Bing 오늘의 배경화면, 풍경 사진, 반려동물 및 일러스트 갤러리.",
    "Bing-Tagesbild, Landschaften, Haustiere und Illustrationsgalerie.",
    "Fond d'écran Bing du jour, paysages, animaux et illustrations.",
    "Fondo diario de Bing, paisajes, mascotas e ilustraciones.",
    "Обои дня Bing, пейзажи, питомцы и галерея иллюстраций.",
  ],
  "plugin.horoscope": [
    "十二星座今日五維運勢指數、幸運色與幸運數字、宜忌提示及運勢簡評",
    "Daily 5-axis zodiac horoscope, lucky color & number, and daily advice.",
    "12星座の今日の運勢指数・ラッキーカラー・ラッキーナンバーを表示。",
    "12별자리 오늘의 5대 운세 지수, 행운의 색/숫자 및 조언을 제공합니다.",
    "Tägliches 12-Sternzeichen-Horoskop mit Glücksfarbe, Glückszahl und Tipps.",
    "Horoscope du jour sur 5 axes, couleur et chiffre porte-bonheur.",
    "Horóscopo diario con índices, color y número de la suerte.",
    "Ежедневный гороскоп по 5 показателям, счастливый цвет и число.",
  ],
};

export function getPluginLocalizedMeta(pluginId, fallbackName = "", fallbackDesc = "", lang = currentLang) {
  const l = normalizeLanguage(lang);
  if (l === "zh-CN") {
    return { name: fallbackName || pluginId, description: fallbackDesc || "" };
  }
  const idx = LANG_INDEX[l];
  const key = String(pluginId || "").trim().toLowerCase();
  const names = PLUGIN_NAMES[key];
  const descs = PLUGIN_DESCS[key];
  return {
    name: (names && names[idx]) || t(fallbackName || pluginId, l),
    description: (descs && descs[idx]) || t(fallbackDesc || "", l),
  };
}

// ---------- Core Exact Phrase Dictionary ----------
// Key: Simplified Chinese source string
// Value: [zh-TW, en, ja, ko, de, fr, es, ru]
const PHRASES = {
  "屏幕时长": PLUGIN_NAMES["plugin.appusage"],
  // === Window Titles & Brand ===
  "MinusOne 设置": ["MinusOne 設定", "MinusOne Settings", "MinusOne 設定", "MinusOne 설정", "MinusOne Einstellungen", "Paramètres MinusOne", "Ajustes de MinusOne", "Настройки MinusOne"],
  "MinusOne 截图标注": ["MinusOne 截圖標註", "MinusOne Screenshot Editor", "MinusOne スクリーンショット編集", "MinusOne 스크린샷 편집", "MinusOne Screenshot-Editor", "MinusOne Éditeur de capture", "MinusOne Editor de capturas", "MinusOne Редактор снимков"],
  "MinusOne 截图固定": ["MinusOne 截圖釘選", "MinusOne Pinned Screenshot", "MinusOne 画面ピン留め", "MinusOne 스크린샷 고정", "MinusOne Angehefteter Screenshot", "MinusOne Capture épinglée", "MinusOne Captura fijada", "MinusOne Закреплённый снимок"],
  "MinusOne 桌面小组件侧边栏": ["MinusOne 桌面小元件側邊欄", "MinusOne Desktop Widget Sidebar", "MinusOne デスクトップウィジェット", "MinusOne 데스크톱 위젯 사이드바", "MinusOne Desktop-Widget-Seitenleiste", "MinusOne Panneau de widgets", "MinusOne Barra lateral de widgets", "MinusOne Боковая панель виджетов"],
  "MinusOne · 灵动负一屏": ["MinusOne · 靈動負一屏", "MinusOne · Desktop Sidebar", "MinusOne · デスクトップサイドバー", "MinusOne · 데스크톱 사이드바", "MinusOne · Desktop-Seitenleiste", "MinusOne · Panneau latéral", "MinusOne · Barra lateral", "MinusOne · Боковая панель"],

  // === Language Setting ===
  "语言": ["語言", "Language", "言語", "언어", "Sprache", "Langue", "Idioma", "Язык"],
  "显示语言": ["顯示語言", "Display Language", "表示言語", "표시 언어", "Anzeigesprache", "Langue d'affichage", "Idioma de visualización", "Язык интерфейса"],
  "切换界面、托盘菜单与所有内置小组件的显示语言（默认简体中文）": [
    "切換介面、系統匣選單與所有內建小元件的顯示語言（預設簡體中文）",
    "Switch language for the UI, tray menu, and all built-in widgets (default: Simplified Chinese)",
    "UI・トレイメニュー・内蔵ウィジェットの表示言語を切り替えます（既定：簡体字中国語）",
    "UI, 트레이 메뉴 및 모든 기본 위젯의 표시 언어를 전환합니다 (기본값: 중국어 간체)",
    "Sprache für Oberfläche, Tray-Menü und alle integrierten Widgets wechseln",
    "Changer la langue de l'interface, du menu système et des widgets intégrés",
    "Cambia el idioma de la interfaz, bandeja y todos los widgets integrados",
    "Переключение языка интерфейса, меню в трее и всех встроенных виджетов",
  ],
  "即时应用于界面、托盘与小组件": [
    "即時套用於介面、系統匣與小元件",
    "Applies instantly to UI, tray, and widgets",
    "UI・トレイ・ウィジェットに即時反映",
    "UI, 트레이 및 위젯에 즉시 적용",
    "Wird sofort auf UI, Tray und Widgets angewendet",
    "S'applique immédiatement à l'interface et aux widgets",
    "Se aplica al instante en la interfaz y widgets",
    "Мгновенно применяется к интерфейсу и виджетам",
  ],

  // === Settings Navigation & Headings ===
  "设置": ["設定", "Settings", "設定", "설정", "Einstellungen", "Paramètres", "Ajustes", "Настройки"],
  "免费版支持 2 ~ 3 列，专业版可按屏幕宽度扩展": ["免費版支援 2 ~ 3 欄，專業版可依螢幕寬度擴展","Free supports 2–3 columns. Pro adapts to screen width.","無料版は2～3列、Proは画面幅まで拡張可能","무료 2~3열, Pro는 화면 너비까지 확장","Kostenlos 2–3 Spalten, Pro bis zur Bildschirmbreite","2 à 3 colonnes gratuites, Pro selon la largeur","Gratis 2–3 columnas, Pro según la pantalla","Бесплатно 2–3 столбца, Pro по ширине экрана"],
  "基本设置": ["基本設定","Basics","基本設定","기본 설정","Grundeinstellungen","Réglages de base","Ajustes básicos","Основные настройки"],
  "小组件背景": ["小元件背景","Widget background","ウィジェットの背景","위젯 배경","Widget-Hintergrund","Fond des widgets","Fondo del widget","Фон виджетов"],
  "显示语言、开机启动与设置窗口": ["顯示語言、開機啟動與設定視窗","Language, startup and settings window","言語、起動、設定画面","언어, 시작 및 설정 창","Sprache, Start und Einstellungen","Langue, démarrage et réglages","Idioma, inicio y ajustes","Язык, запуск и окно настроек"],
  "请通过 Microsoft Store 获取更新": ["請透過 Microsoft Store 取得更新","Get updates through Microsoft Store","Microsoft Store から更新してください","Microsoft Store에서 업데이트하세요","Updates über den Microsoft Store beziehen","Mise à jour via le Microsoft Store","Actualiza desde Microsoft Store","Обновите через Microsoft Store"],
  "0% 为不透明，调高后仍保留底色以便阅读": ["0% 為不透明，調高後仍保留底色以便閱讀","0% is opaque. Some tint remains for readability.","0% は不透明。読みやすさのため背景色を残します。","0%는 불투명합니다. 가독성을 위해 배경색이 유지됩니다.","0 % ist undurchsichtig. Eine Tönung erhält die Lesbarkeit.","0 % est opaque. Une teinte reste pour la lisibilité.","0 % es opaco. Se conserva un tono para facilitar la lectura.","0 % — непрозрачный фон. Оттенок сохраняется для читаемости."],
  "常规": ["一般", "General", "一般", "일반", "Allgemein", "Général", "General", "Общие"],
  "外观": ["外觀", "Appearance", "外観", "외관", "Darstellung", "Apparence", "Apariencia", "Внешний вид"],
  "布局与组件": ["版面與元件", "Layout & Widgets", "レイアウトとウィジェット", "레이아웃 및 위젯", "Layout & Widgets", "Disposition et widgets", "Diseño y widgets", "Макет и виджеты"],
  "布局与小组件": ["版面與小元件", "Layout & Widgets", "レイアウトとウィジェット", "레이아웃 및 위젯", "Layout & Widgets", "Disposition et widgets", "Diseño y widgets", "Макет и виджеты"],
  "呼出与窗口": ["喚出與視窗", "Trigger & Window", "呼び出しとウィンドウ", "호출 및 창", "Aufruf & Fenster", "Affichage et fenêtre", "Activación y ventana", "Вызов и окно"],
  "通知": ["通知", "Notifications", "通知", "알림", "Benachrichtigungen", "Notifications", "Notificaciones", "Уведомления"],
  "插件设置": ["外掛設定", "Plugin Settings", "プラグイン設定", "플러그인 설정", "Plugin-Einstellungen", "Réglages des extensions", "Ajustes de plugins", "Настройки плагинов"],
  "关于作者": ["關於作者", "About the Author", "作者について", "개발자 소개", "Über den Autor", "À propos de l’auteur", "Acerca del autor", "Об авторе"],
  "开启通知歌词": ["開啟通知歌詞", "Show lyrics in notifications", "通知に歌詞を表示", "알림에 가사 표시", "Liedtext in Benachrichtigungen", "Paroles dans les notifications", "Letras en notificaciones", "Текст песни в уведомлениях"],
  "暂停自动隐藏": ["暫停自動隱藏", "Hide when paused", "一時停止時に非表示", "일시 정지 시 숨기기", "Bei Pause ausblenden", "Masquer en pause", "Ocultar al pausar", "Скрывать при паузе"],
  "桌面模式隐藏通知歌词": ["桌面模式隱藏通知歌詞", "Hide lyrics in desktop notifications", "デスクトップの通知欄で歌詞を隠す", "바탕 화면 알림에서 가사 숨기기", "Liedtext im Desktopbereich ausblenden", "Masquer les paroles sur le bureau", "Ocultar letras en el escritorio", "Скрывать текст в панели рабочего стола"],
  "侧滑模式隐藏通知歌词": ["側滑模式隱藏通知歌詞", "Hide lyrics in the slide-out panel", "サイドパネルの通知欄で歌詞を隠す", "사이드 패널 알림에서 가사 숨기기", "Liedtext in der Seitenleiste ausblenden", "Masquer les paroles dans le panneau latéral", "Ocultar letras en el panel lateral", "Скрывать текст в боковой панели"],
  "播放": ["播放", "Playing", "再生", "재생", "Wiedergabe", "Lecture", "Reproducción", "Воспроизведение"],
  "显示秒数": ["顯示秒數", "Show seconds", "秒を表示", "초 표시", "Sekunden anzeigen", "Afficher les secondes", "Mostrar segundos", "Показывать секунды"],
  "暂无可配置的插件": ["暫無可設定的外掛", "No configurable plugins", "設定可能なプラグインはありません", "설정 가능한 플러그인이 없습니다", "Keine konfigurierbaren Plugins", "Aucune extension configurable", "No hay plugins configurables", "Нет настраиваемых плагинов"],
  "插件设置保存失败": ["外掛設定儲存失敗", "Could not save plugin settings", "設定を保存できません", "설정 저장 실패", "Speichern fehlgeschlagen", "Échec de l’enregistrement", "Error al guardar", "Ошибка сохранения"],
  "数据与关于": ["資料與關於", "Data & About", "データと情報", "데이터 및 정보", "Daten & Info", "Données et à propos", "Datos y acerca de", "Данные и о программе"],
  "专业版授权": ["專業版授權", "Pro License", "Pro ライセンス", "Pro 라이선스", "Pro-Lizenz", "Licence Pro", "Licencia Pro", "Лицензия Pro"],
  "已激活": ["已啟用", "Activated", "有効化済み", "활성화됨", "Aktiviert", "Activé", "Activado", "Активировано"],
  "未激活": ["未啟用", "Free", "未認証", "미인증", "Kostenlos", "Gratuit", "Gratis", "Бесплатная"],
  "去激活 →": ["去啟用 →", "Activate →", "認証する →", "활성화 →", "Aktivieren →", "Activer →", "Activar →", "Активировать →"],
  "外观与材质": ["外觀與材質", "Appearance", "外観と質感", "외관 및 재질", "Aussehen", "Apparence", "Apariencia", "Внешний вид"],
  "毛玻璃与主题": ["毛玻璃與主題", "Glass & Theme", "ガラスとテーマ", "유리 및 테마", "Glas & Design", "Verre et thème", "Cristal y tema", "Стекло и тема"],
  "列数 · 交互 · 刷新": ["欄數 · 互動 · 重新整理", "Columns · Gestures · Refresh", "列数・操作・更新", "열 수 · 동작 · 새로고침", "Spalten · Gesten · Intervall", "Colonnes · Gestes · Fréquence", "Columnas · Gestos · Frecuencia", "Колонки · Жесты · Обновление"],
  "桌面常驻与边缘滑出": ["桌面常駐與邊緣滑出", "Desktop Pin & Edge Slide", "デスクトップ常駐・端スライド", "바탕화면 고정 및 가장자리 슬라이드", "Desktop-Fixierung & Rand-Slide", "Ancrage bureau et bord", "Anclaje y borde derecho", "Закрепление и край экрана"],
  "横幅与系统接管": ["橫幅與系統接管", "Banners & System Takeover", "バナーとシステム通知", "배너 및 시스템 알림", "Banner & Systemübernahme", "Bannières et notifications", "Banners y sistema", "Баннеры и система"],
  "设置窗口 · 启动 · 更新": ["設定視窗 · 啟動 · 更新", "Window · Startup · Update", "設定・起動・更新", "설정 창 · 시작 · 업데이트", "Fenster · Autostart · Updates", "Fenêtre · Démarrage · MàJ", "Ventana · Inicio · Actualizaciones", "Окно · Запуск · Обновления"],
  "开机启动、设置窗口偏好与版本更新策略": [
    "開機啟動、設定視窗偏好與版本更新策略",
    "Language, startup, settings window preference, and update policy",
    "言語・自動起動・設定ウィンドウ・アップデート方針",
    "언어, 시작 프로그램, 설정 창 및 업데이트 정책",
    "Sprache, Autostart, Einstellungsfenster und Update-Richtlinie",
    "Langue, démarrage, fenêtre de paramètres et mises à jour",
    "Idioma, inicio, ventana de ajustes y política de actualización",
    "Язык, автозапуск, окно настроек и политика обновлений",
  ],
  "主题配色、毛玻璃透明材质与底部操作栏": [
    "主題配色、毛玻璃透明材質與底部操作列",
    "Theme colors, translucent glass surface, and bottom action bar",
    "テーマ配色、すりガラス透過、下部アクションバー",
    "테마 색상, 반투명 유리 재질 및 하단 작업 표시줄",
    "Farbschema, transparente Oberfläche und untere Aktionsleiste",
    "Thème, transparence vitrée et barre d'actions inférieure",
    "Tema, superficie translúcida y barra de acciones inferior",
    "Тема, прозрачное стекло и нижняя панель действий",
  ],
  "面板列数、同尺寸组件堆叠、编辑手势与硬件监控刷新率": [
    "面板欄數、同尺寸元件堆疊、編輯手勢與硬體監控重新整理率",
    "Grid columns, widget stacking, edit gestures, and telemetry interval",
    "グリッド列数、ウィジェット重ね置き、編集操作、監視更新間隔",
    "그리드 열 수, 위젯 스택, 편집 제스처 및 모니터링 주기",
    "Spaltenanzahl, Widget-Stapel, Bearbeitungsgesten und Abtastrate",
    "Colonnes, empilement des widgets, gestes d'édition et rafraîchissement",
    "Columnas, apilado de widgets, gestos de edición e intervalo de muestreo",
    "Колонки, стопки виджетов, жесты редактирования и интервал опроса",
  ],
  "桌面常驻、屏幕右边缘滑出唤出、自动收起与全屏免打扰": [
    "桌面常駐、螢幕右邊緣滑出喚出、自動收合與全螢幕免打擾",
    "Desktop layer pinning, right-edge slide-in, auto-hide, and game DND",
    "デスクトップ常駐、右端スライド呼び出し、自動格納、ゲーム中非表示",
    "바탕화면 상시 표시, 오른쪽 가장자리 슬라이드, 자동 숨김 및 게임 방해 금지",
    "Desktop-Anzeige, rechter Rand-Slide, automatisches Ausblenden & Spielmodus",
    "Affichage bureau, glissement bord droit, masquage auto et mode jeu",
    "Anclaje en escritorio, borde derecho, ocultado automático y modo juego",
    "Закрепление на рабочем столе, вызов с правого края и игровой режим",
  ],
  "横幅提醒、系统通知接管、停留时长与分组折叠": [
    "橫幅提醒、系統通知接管、停留時長與分組折疊",
    "Banner alerts, Windows notification takeover, duration, and grouping",
    "バナー通知、システム通知の統合、表示時間、グループ折りたたみ",
    "배너 알림, 시스템 알림 통합, 표시 시간 및 그룹 접기",
    "Banner-Hinweise, Systembenachrichtigungen, Dauer und Gruppierung",
    "Bannières, reprise des notifications système, durée et regroupement",
    "Banners, captura de notificaciones del sistema, duración y agrupación",
    "Баннеры, перехват системных уведомлений, длительность и группировка",
  ],
  "本地插件目录、异常日志排查、问题反馈与开源协议": [
    "本機外掛目錄、異常記錄排查、問題回饋與開源協議",
    "Local plugins folder, diagnostic logs, feedback, and open-source license",
    "プラグインフォルダ、ログ確認、フィードバック、ライセンス情報",
    "로컬 플러그인 폴더, 오류 로그, 피드백 및 오픈소스 라이선스",
    "Lokaler Plugin-Ordner, Diagnoseprotokolle, Feedback und Lizenz",
    "Dossier des plugins, journaux, commentaires et licence open-source",
    "Carpeta de plugins, registros, comentarios y licencia de código abierto",
    "Папка плагинов, журналы, обратная связь и лицензия",
  ],

  // === Settings Groups & Controls ===
  "开机启动": ["開機啟動", "Startup", "自動起動", "시작 프로그램", "Autostart", "Démarrage", "Inicio", "Автозапуск"],
  "随 Windows 启动": ["隨 Windows 啟動", "Launch at Windows Startup", "Windows 起動時に実行", "Windows 시작 시 자동 실행", "Mit Windows starten", "Lancer avec Windows", "Iniciar con Windows", "Запускать с Windows"],
  "开机自动启动": ["開機自動啟動", "Launch at Startup", "Windows 起動時に実行", "시작 시 자동 실행", "Autostart", "Démarrage auto", "Inicio automático", "Автозапуск"],
  "登录系统时自动在后台启动 MinusOne（仅手动开启后生效）": [
    "登入系統時自動在背景啟動 MinusOne（僅手動開啟後生效）",
    "Start MinusOne in the background when you sign in (opt-in only)",
    "サインイン時に MinusOne をバックグラウンド起動（手動有効時のみ）",
    "로그인 시 백그라운드에서 MinusOne 자동 실행 (수동 활성화 시 적용)",
    "MinusOne beim Anmelden im Hintergrund starten (nur nach Aktivierung)",
    "Démarrer MinusOne en arrière-plan à la connexion (sur activation)",
    "Iniciar MinusOne en segundo plano al iniciar sesión (solo si se activa)",
    "Запускать MinusOne в фоне при входе в систему (только вручную)",
  ],
  "仅在手动开启后生效（符合商店规范）": [
    "僅在手動開啟後生效（符合商店規範）",
    "Only takes effect when manually enabled",
    "手動でオンにした場合のみ有効",
    "수동으로 켠 경우에만 적용됩니다",
    "Nur bei manueller Aktivierung wirksam",
    "Actif uniquement après activation manuelle",
    "Solo tiene efecto al activarse manualmente",
    "Действует только при ручном включении",
  ],
  "设置界面": ["設定介面", "Settings Interface", "設定画面", "설정 화면", "Einstellungsansicht", "Interface des paramètres", "Interfaz de ajustes", "Окно настроек"],
  "设置窗口": ["設定視窗", "Settings Window", "設定ウィンドウ", "설정 창", "Einstellungsfenster", "Fenêtre des paramètres", "Ventana de ajustes", "Окно настроек"],
  "点击底部「设置」或托盘菜单时，在组件内嵌抽屉或独立窗口打开": [
    "點擊底部「設定」或系統匣選單時，在元件內嵌抽屜或獨立視窗開啟",
    "Open settings in the embedded drawer or a standalone window",
    "設定をパネル内ドロワーまたは独立ウィンドウで開く",
    "설정을 패널 내 서랍 또는 독립 창으로 엽니다",
    "Einstellungen im Panel-Drawer oder als eigenes Fenster öffnen",
    "Ouvrir les paramètres dans le panneau ou une fenêtre dédiée",
    "Abrir los ajustes en el panel o en una ventana independiente",
    "Открывать настройки внутри панели или в отдельном окне",
  ],
  "组件窗口": ["元件視窗", "In-Panel", "パネル内", "패널 내", "Im Panel", "Dans le panneau", "En el panel", "В панели"],
  "独立窗口": ["獨立視窗", "Window", "独立ウィンドウ", "독립 창", "Fenster", "Fenêtre", "Ventana", "Окно"],
  "内嵌设置分组展示": ["內嵌設定分組展示", "In-Panel Section Mode", "パネル内セクション表示", "패널 내 섹션 표시", "Abschnitte im Panel", "Sections du panneau", "Secciones del panel", "Секции в панели"],
  "分组展示": ["分組展示", "Section Mode", "セクション表示", "섹션 표시", "Abschnitte", "Sections", "Secciones", "Секции"],
  "在「组件窗口」模式下使用内嵌设置抽屉时的分组展开方式": [
    "在「元件視窗」模式下使用內嵌設定抽屜時的分組展開方式",
    "How setting sections expand when using the in-panel drawer",
    "パネル内設定ドロワーでのセクション展開方式",
    "패널 내 설정 서랍에서 섹션을 펼치는 방식",
    "Wie Abschnitte im integrierten Einstellungs-Drawer aufgeklappt werden",
    "Mode d'ouverture des sections dans le tiroir intégré",
    "Cómo se expanden las secciones en el cajón integrado",
    "Способ раскрытия разделов во встроенной панели настроек",
  ],
  "始终展开": ["始終展開", "Always Open", "常に展開", "항상 펼치기", "Immer offen", "Toujours ouvert", "Siempre abierto", "Всегда открыто"],
  "自动展开": ["自動展開", "Auto Expand", "自動展開", "자동 펼치기", "Automatisch", "Auto", "Automático", "Авто"],
  "版本更新": ["版本更新", "App Updates", "アップデート", "버전 업데이트", "App-Updates", "Mises à jour", "Actualizaciones", "Обновления"],
  "自动检查更新": ["自動檢查更新", "Auto Update", "自動アップデート", "자동 업데이트", "Automatische Updates", "Mises à jour auto", "Actualización automática", "Автообновление"],
  "安装包下载完成后，自动安装并重启 MinusOne": ["下載完成後自動安裝並重新啟動 MinusOne","Automatically install and restart MinusOne after download","ダウンロード後に自動インストールし、MinusOne を再起動","다운로드 후 자동 설치하고 MinusOne 재시작","Nach dem Download automatisch installieren und MinusOne neu starten","Installer et redémarrer MinusOne après le téléchargement","Instalar y reiniciar MinusOne al finalizar la descarga","Установить и перезапустить MinusOne после загрузки"],
  "自动更新": ["自動更新", "Auto Update", "自動更新", "자동 업데이트", "Auto-Update", "MàJ auto", "Auto-actualizar", "Автообновление"],
  "发现新版本后静默下载并自动安装重启（Gitee 优先，异常自动回退 GitHub）": [
    "發現新版本後靜默下載並自動安裝重新啟動（Gitee 優先，異常自動回退 GitHub）",
    "Silently download and install updates automatically when available",
    "新バージョン検出時にバックグラウンドでダウンロードし自動更新",
    "새 버전 발견 시 백그라운드에서 다운로드 후 자동 설치",
    "Updates im Hintergrund laden und automatisch installieren",
    "Télécharger et installer automatiquement les mises à jour en arrière-plan",
    "Descargar e instalar actualizaciones automáticamente en segundo plano",
    "Тихая загрузка и автоматическая установка новых версий",
  ],
  "开启后静默下载并自动安装重启（Gitee 优先，异常自动回退 GitHub）": [
    "開啟後靜默下載並自動安裝重新啟動（Gitee 優先，異常自動回退 GitHub）",
    "Silently download and install updates automatically when enabled",
    "有効時はバックグラウンドで自動ダウンロード＆更新",
    "활성화 시 백그라운드 자동 다운로드 및 설치",
    "Lädt und installiert Updates automatisch im Hintergrund",
    "Téléchargement et installation silencieux en arrière-plan",
    "Descarga e instalación silenciosa en segundo plano",
    "Автоматическая тихая загрузка и установка обновлений",
  ],
  "更新检测周期": ["更新偵測週期", "Check Interval", "更新チェック間隔", "업데이트 확인 주기", "Prüfintervall", "Fréquence de vérification", "Intervalo de búsqueda", "Интервал проверки"],
  "后台自动检测远端新版本的时间间隔": [
    "背景自動偵測遠端新版本的時間間隔",
    "How often MinusOne checks for new releases in the background",
    "バックグラウンドで新バージョンを確認する間隔",
    "백그라운드에서 새 버전을 확인하는 시간 간격",
    "Wie oft im Hintergrund nach neuen Versionen gesucht wird",
    "Fréquence de vérification des nouvelles versions en arrière-plan",
    "Frecuencia con la que se buscan nuevas versiones en segundo plano",
    "Как часто проверять наличие новых версий в фоне",
  ],
  "版本状态": ["版本狀態", "Version Status", "バージョン状態", "버전 상태", "Versionsstatus", "État de la version", "Estado de versión", "Статус версии"],
  "当前已是最新版本": ["目前已是最新版本", "You are up to date", "最新バージョンです", "최신 버전입니다", "Auf dem neuesten Stand", "Vous êtes à jour", "Tienes la última versión", "Установлена последняя версия"],
  "检查更新": ["檢查更新", "Check Updates", "更新を確認", "업데이트 확인", "Prüfen", "Vérifier", "Buscar", "Проверить"],
  "检查中...": ["檢查中...", "Checking...", "確認中...", "확인 중...", "Prüfe...", "Vérification...", "Buscando...", "Проверка..."],
  "检查或下载更新失败": ["檢查或下載更新失敗", "Update check or download failed", "更新の確認またはダウンロードに失敗", "업데이트 확인 또는 다운로드 실패", "Update-Prüfung fehlgeschlagen", "Échec de la mise à jour", "Error al buscar actualizaciones", "Ошибка проверки обновлений"],
  "立即安装更新": ["立即安裝更新", "Install Update", "今すぐ更新", "지금 업데이트", "Jetzt installieren", "Installer maintenant", "Instalar ahora", "Установить сейчас"],

  // === Appearance ===
  "主题与材质": ["主題與材質", "Theme & Material", "テーマと質感", "테마 및 재질", "Design & Material", "Thème et matériau", "Tema y material", "Тема и материал"],
  "主题模式": ["主題模式", "Theme Mode", "テーマモード", "테마 모드", "Farbschema", "Mode de thème", "Tema", "Тема оформления"],
  "同时应用于负一屏小组件面板与独立设置窗口": [
    "同時套用於負一屏小元件面板與獨立設定視窗",
    "Applies to both the sidebar widget panel and standalone settings window",
    "サイドバーと独立設定ウィンドウの両方に適用されます",
    "사이드바 패널과 독립 설정 창 모두에 적용됩니다",
    "Gilt für die Seitenleiste und das Einstellungsfenster",
    "S'applique au panneau latéral et à la fenêtre de paramètres",
    "Se aplica al panel lateral y a la ventana de ajustes",
    "Применяется к боковой панели и окну настроек",
  ],
  "深色": ["深色", "Dark", "ダーク", "다크", "Dunkel", "Sombre", "Oscuro", "Тёмная"],
  "浅色": ["淺色", "Light", "ライト", "라이트", "Hell", "Clair", "Claro", "Светлая"],
  "跟随系统": ["跟隨系統", "System", "システム", "시스템", "System", "Système", "Sistema", "Системная"],
  "设置模式": ["設定模式", "Customize mode", "設定対象", "설정 대상", "Modus auswählen", "Mode à personnaliser", "Modo que configurar", "Настраиваемый режим"],
  "桌面模式": ["桌面模式", "Desktop", "デスクトップ", "바탕 화면", "Desktop", "Bureau", "Escritorio", "Рабочий стол"],
  "侧滑模式": ["側滑模式", "Slide-out", "サイドパネル", "사이드 패널", "Seitenleiste", "Volet latéral", "Panel lateral", "Боковая панель"],
  "背景材质": ["背景材質", "Material", "背景の質感", "배경 재질", "Material", "Matière", "Material", "Материал"],
  "纯色": ["純色", "Solid", "単色", "단색", "Einfarbig", "Uni", "Liso", "Сплошной"],
  "毛玻璃": ["毛玻璃", "Frosted glass", "すりガラス", "반투명 유리", "Milchglas", "Verre dépoli", "Vidrio esmerilado", "Матовое стекло"],
  "窗口始终透明，两个模式分别保存": ["視窗一律透明，兩種模式分別儲存", "The window stays transparent. Each mode saves its own settings.", "ウィンドウは常に透明です。設定はモードごとに保存されます。", "창은 항상 투명하며 모드별로 따로 저장합니다.", "Das Fenster bleibt transparent. Jeder Modus wird separat gespeichert.", "La fenêtre reste transparente. Chaque mode a ses propres réglages.", "La ventana sigue transparente. Los ajustes se guardan por modo.", "Окно всегда прозрачно. Настройки режимов сохраняются отдельно."],
  "纯色随主题切换白色或深灰色": ["純色隨主題切換白色或深灰色", "Solid uses white or dark gray to match the theme.", "単色はテーマに応じて白または濃いグレーになります。", "테마에 따라 흰색 또는 짙은 회색을 사용합니다.", "Je nach Design weiß oder dunkelgrau.", "Blanc ou gris foncé selon le thème.", "Blanco o gris oscuro según el tema.", "Белый или тёмно-серый цвет в зависимости от темы."],
  "0% 为不透明，毛玻璃会保留底色以便阅读": ["0% 為不透明，毛玻璃會保留底色以便閱讀", "0% is opaque. Frosted glass keeps a tint for readability.", "0% は不透明です。すりガラスは読みやすいように色を残します。", "0%는 불투명합니다. 유리는 가독성을 위해 색을 유지합니다.", "0 % ist undurchsichtig. Milchglas bleibt leicht getönt.", "0 % est opaque. Le verre dépoli garde une teinte pour la lisibilité.", "0 % es opaco. El vidrio conserva un tono para facilitar la lectura.", "0 % — непрозрачный фон. Матовое стекло сохраняет оттенок для читаемости."],
  "隐藏负一屏底板，让小组件直接悬浮在桌面壁纸之上": [
    "隱藏負一屏底板，讓小元件直接懸浮在桌面桌布之上",
    "Hide the sidebar backdrop so widgets float directly over your wallpaper",
    "背景板を非表示にしてウィジェットを壁紙上に直接配置",
    "사이드바 배경을 숨겨 위젯을 배경화면 위에 직접 띄웁니다",
    "Hintergrund ausblenden, sodass Widgets direkt auf dem Desktop schweben",
    "Masquer le fond pour que les widgets flottent sur le papier peint",
    "Ocultar el fondo para que los widgets floten sobre el escritorio",
    "Скрыть подложку, чтобы виджеты парили прямо над обоями",
  ],
  "小组件透明度": ["小元件透明度", "Widget Transparency", "ウィジェット透過率", "위젯 투명도", "Widget-Transparenz", "Transparence des widgets", "Transparencia de widgets", "Прозрачность виджетов"],
  "背景模糊": ["背景模糊", "Background blur", "背景のぼかし", "배경 흐림", "Hintergrundunschärfe", "Flou d’arrière-plan", "Desenfoque del fondo", "Размытие фона"],
  "模糊小组件背后的窗口或壁纸，0% 保留原有毛玻璃效果": ["模糊小工具背後的視窗或桌布，0% 保留原有毛玻璃效果", "Blur windows or wallpaper behind widgets. 0% keeps the original frosted glass.", "ウィジェット背面のウィンドウや壁紙をぼかします。0% で元のすりガラス効果を維持します。", "위젯 뒤 창이나 배경화면을 흐리게 합니다. 0%는 기존 효과를 유지합니다.", "Weichzeichnung hinter Widgets. 0 % behält das ursprüngliche Milchglas bei.", "Floute le fond derrière les widgets. 0 % conserve le verre dépoli initial.", "Difumina el fondo de los widgets. 0 % mantiene el efecto original.", "Размывает окна или обои под виджетами. 0 % сохраняет исходный эффект."],
  "调节卡片表面的毛玻璃透光程度（0% 为纯色不透明）": [
    "調節卡片表面的毛玻璃透光程度（0% 為純色不透明）",
    "Adjust card translucency (0% = solid opaque)",
    "カードの透け具合を調整（0% で完全不透明）",
    "위젯 카드의 투명도를 조절합니다 (0% = 불투명)",
    "Transparenz der Widget-Karten anpassen (0 % = deckend)",
    "Ajuster la translucidité des cartes (0 % = opaque)",
    "Ajustar la translucidez de las tarjetas (0 % = opaco)",
    "Настройка прозрачности карточек (0% — непрозрачные)",
  ],
  "操作栏": ["操作列", "Action Bar", "アクションバー", "작업 표시줄", "Aktionsleiste", "Barre d'actions", "Barra de acciones", "Панель действий"],
  "底部操作栏": ["底部操作列", "Bottom Action Bar", "下部アクションバー", "하단 작업 표시줄", "Untere Aktionsleiste", "Barre inférieure", "Barra inferior", "Нижняя панель"],
  "控制面板底部「编辑 / 设置」按钮常驻还是悬停时浮现": [
    "控制面板底部「編輯 / 設定」按鈕常駐還是懸停時浮現",
    "Keep bottom Edit / Settings buttons always visible or show on hover",
    "下部の「編集・設定」ボタンを常時表示またはホバー時のみ表示",
    "하단 편집/설정 버튼을 항상 표시하거나 마우스 오버 시 표시",
    "Untere Bearbeiten/Einstellungen-Leiste dauerhaft oder bei Hover zeigen",
    "Afficher les boutons Éditer/Paramètres en permanence ou au survol",
    "Mantener visibles los botones inferiores o mostrarlos al pasar el ratón",
    "Показывать кнопки внизу постоянно или только при наведении",
  ],
  "常驻": ["常駐", "Always", "常時表示", "항상 표시", "Immer", "Toujours", "Siempre", "Всегда"],
  "自动隐藏": ["自動隱藏", "Auto-Hide", "自動非表示", "자동 숨김", "Ausblenden", "Auto-masquer", "Auto-ocultar", "Скрывать"],

  // === Layout & Widgets ===
  "网格与叠放": ["格線與疊放", "Grid & Stacking", "グリッドとスタック", "그리드 및 스택", "Raster & Stapel", "Grille et empilement", "Cuadrícula y apilado", "Сетка и стопки"],
  "侧滑独立布局": ["側滑獨立佈局", "Separate slide-out layout", "サイドバー専用レイアウト", "사이드바 독립 레이아웃", "Eigenes Seitenleistenlayout", "Disposition latérale distincte", "Diseño lateral independiente", "Отдельный макет панели"],
  "桌面列数": ["桌面欄數", "Desktop columns", "デスクトップの列数", "바탕 화면 열 수", "Desktop-Spalten", "Colonnes du bureau", "Columnas del escritorio", "Столбцы рабочего стола"],
  "侧滑列数": ["側滑欄數", "Slide-out columns", "サイドバーの列数", "사이드바 열 수", "Seitenleistenspalten", "Colonnes du panneau", "Columnas del panel", "Столбцы панели"],
  "工具箱": ["工具箱", "Toolbox", "ツールボックス", "도구 상자", "Werkzeugkasten", "Boîte à outils", "Herramientas", "Инструменты"],
  "时间戳": ["時間戳", "Timestamp", "タイムスタンプ", "타임스탬프", "Zeitstempel", "Horodatage", "Marca de tiempo", "Метка времени"],
  "汇率转换": ["匯率轉換", "Currency", "通貨換算", "환율 계산", "Währung", "Devises", "Divisas", "Валюты"],
  "大写表": ["大寫表", "Chinese digits", "大字", "한자 숫자", "Chin. Ziffern", "Chiffres chinois", "Cifras chinas", "Цифры КНР"],
  "组件列数": ["元件欄數", "Grid Columns", "ウィジェット列数", "위젯 열 수", "Spaltenanzahl", "Nombre de colonnes", "Columnas", "Количество колонок"],
  "侧边栏横向容纳的网格列数（免费版支持 2 ~ 3 列，Pro 不限）": [
    "側邊欄橫向容納的格線欄數（免費版支援 2 ~ 3 欄，Pro 不限）",
    "Horizontal grid columns in the sidebar (2–3 free, unlimited with Pro)",
    "サイドバーの横列数（無料版 2〜3 列、Pro 無制限）",
    "사이드바 가로 그리드 열 수 (무료 2~3열, Pro 무제한)",
    "Horizontale Spaltenanzahl (2–3 kostenlos, unbegrenzt mit Pro)",
    "Colonnes horizontales du panneau (2–3 gratuit, illimité avec Pro)",
    "Columnas horizontales del panel (2–3 gratis, ilimitado con Pro)",
    "Число колонок сетки (2–3 бесплатно, без ограничений в Pro)",
  ],
  "组件堆叠": ["元件堆疊", "Widget Stacking", "ウィジェットスタック", "위젯 스택", "Widget-Stapel", "Empilement de widgets", "Apilado de widgets", "Стопки виджетов"],
  "编辑模式下可将相同尺寸的小组件拖入叠放，悬停滚轮上下切换": [
    "編輯模式下可將相同尺寸的小元件拖入疊放，懸停滾輪上下切換",
    "Drag same-size widgets together in Edit Mode; scroll to cycle",
    "編集モードで同サイズを重ね置きし、ホイールで切り替え",
    "편집 모드에서 같은 크기의 위젯을 겹쳐 놓고 스크롤로 전환",
    "Gleich große Widgets im Bearbeitungsmodus stapeln, per Mausrad wechseln",
    "Empiler les widgets de même taille en mode édition ; défiler pour changer",
    "Apila widgets del mismo tamaño en modo edición y gira la rueda para cambiar",
    "Складывайте виджеты одного размера в стопку и листайте колесом",
  ],
  "编辑模式下可将相同尺寸的小组件拖入叠放，点击展开调整切换顺序": [
    "編輯模式下可將相同尺寸的小元件拖入疊放，點擊展開調整切換順序",
    "Drag same-size widgets together in Edit Mode to stack and reorder",
    "編集モードで同サイズを重ね置きし、クリックで並び替え",
    "편집 모드에서 같은 크기의 위젯을 겹쳐 순서를 조정합니다",
    "Gleich große Widgets im Bearbeitungsmodus stapeln und sortieren",
    "Empiler les widgets de même taille en mode édition pour les réorganiser",
    "Apila widgets del mismo tamaño en modo edición y reordénalos",
    "Складывайте виджеты одного размера и меняйте их порядок",
  ],
  "编辑交互": ["編輯互動", "Edit Interaction", "編集操作", "편집 동작", "Bearbeitung", "Interaction d'édition", "Interacción de edición", "Редактирование"],
  "进入编辑方式": ["進入編輯方式", "Enter Edit Mode", "編集モードの入り方", "편집 모드 진입 방식", "Bearbeitungsmodus", "Entrer en mode édition", "Modo de edición", "Вход в редактирование"],
  "切换通过长按组件 1 秒或点击底部编辑按钮进入布局编辑态": [
    "切換透過長按元件 1 秒或點擊底部編輯按鈕進入版面編輯態",
    "Enter layout editing by long-pressing a widget (1s) or clicking Edit",
    "ウィジェット1秒長押しまたは下部ボタンで編集モードへ切り替え",
    "위젯 1초 길게 누르기 또는 하단 편집 버튼으로 편집 모드 진입",
    "Bearbeitung per 1s-Langdruck auf ein Widget oder über die Schaltfläche",
    "Activer l'édition par appui long (1 s) ou via le bouton Éditer",
    "Entra en edición manteniendo pulsado 1 s o pulsando el botón Editar",
    "Вход удержанием виджета (1 с) или нажатием кнопки «Изменить»",
  ],
  "长按组件 1 秒": ["長按元件 1 秒", "Long Press (1s)", "1秒長押し", "1초 길게 누르기", "1s drücken", "Appui long (1 s)", "Pulsación larga", "Удержание 1 с"],
  "点击编辑按钮": ["點擊編輯按鈕", "Edit Button", "編集ボタン", "편집 버튼", "Schaltfläche", "Bouton Éditer", "Botón Editar", "Кнопка"],
  "组件缩放方式": ["元件縮放方式", "Widget Resize Mode", "サイズ変更方法", "위젯 크기 조절", "Größenänderung", "Redimensionnement", "Cambio de tamaño", "Размер виджета"],
  "编辑模式下切换细 / 小 / 中 / 大四档尺寸的操作方式": [
    "編輯模式下切換細 / 小 / 中 / 大四檔尺寸的操作方式",
    "How to switch between Slim / Small / Medium / Large sizes in Edit Mode",
    "編集モードで細・小・中・大サイズを切り替える操作方法",
    "편집 모드에서 얇게/작게/중간/크게 크기를 전환하는 방식",
    "Wie zwischen Schmal / Klein / Mittel / Groß gewechselt wird",
    "Comment changer entre les tailles Fin / Petit / Moyen / Grand",
    "Cómo cambiar entre tamaños Fino / Pequeño / Mediano / Grande",
    "Как переключать размеры (узкий / малый / средний / большой)",
  ],
  "点击切换": ["點擊切換", "Click Cycle", "クリック切替", "클릭 전환", "Klick", "Clic", "Clic", "Клик"],
  "拖拽边角": ["拖曳邊角", "Drag Corner", "角をドラッグ", "모서리 드래그", "Ecke ziehen", "Glisser le coin", "Arrastrar esquina", "Тянуть угол"],
  "性能与采样": ["效能與取樣", "Performance & Sampling", "パフォーマンス", "성능 및 샘플링", "Leistung & Abtastung", "Performances", "Rendimiento", "Производительность"],
  "监控刷新间隔": ["監控重新整理間隔", "Monitor Refresh Interval", "監視更新間隔", "모니터링 새로고침 간격", "Aktualisierungsintervall", "Intervalle de suivi", "Intervalo de monitoreo", "Интервал мониторинга"],
  "系统占用 CPU / GPU / 内存 / 网速遥测的采样周期（1 ~ 5 秒）": [
    "系統佔用 CPU / GPU / 記憶體 / 網速遙測的取樣週期（1 ~ 5 秒）",
    "Sampling interval for CPU / GPU / RAM / Network telemetry (1–5s)",
    "CPU・GPU・メモリ・通信速度の計測間隔（1〜5秒）",
    "CPU / GPU / 메모리 / 네트워크 측정 주기 (1~5초)",
    "Abtastintervall für CPU / GPU / RAM / Netzwerk (1–5 s)",
    "Intervalle d'échantillonnage CPU / GPU / RAM / Réseau (1–5 s)",
    "Intervalo de muestreo de CPU / GPU / RAM / Red (1–5 s)",
    "Период опроса CPU / GPU / ОЗУ / сети (1–5 с)",
  ],

  // === Trigger & Window ===
  "常驻与唤出": ["常駐與喚出", "Pin & Trigger", "常駐と呼び出し", "고정 및 호출", "Anheften & Aufruf", "Ancrage et déclencheur", "Anclaje y activación", "Закрепление и вызов"],
  "桌面始终显示": ["桌面始終顯示", "Always Show on Desktop", "デスクトップに常駐", "바탕화면 상시 표시", "Auf Desktop anzeigen", "Toujours sur le bureau", "Mostrar en escritorio", "Всегда на рабочем столе"],
  "贴合桌面图标层常驻显示，Win + D 返回桌面也不会隐藏": [
    "貼合桌面圖示層常駐顯示，Win + D 返回桌面也不會隱藏",
    "Stay pinned to the desktop layer even when pressing Win + D",
    "デスクトップ層に常駐し、Win + D でも非表示になりません",
    "바탕화면 아이콘 레이어에 고정되어 Win + D를 눌러도 숨겨지지 않습니다",
    "Bleibt auf der Desktop-Ebene fixiert, auch bei Win + D",
    "Reste épinglé au bureau même avec Win + D",
    "Permanece fijado en el escritorio incluso al pulsar Win + D",
    "Закреплена на рабочем столе, не скрывается по Win + D",
  ],
  "在桌面壁纸层常驻显示，切回桌面立即可见": [
    "在桌面桌布層常駐顯示，切回桌面立即可見",
    "Stay pinned on the desktop wallpaper layer",
    "壁紙層に常駐しデスクトップ表示時にすぐ確認可能",
    "바탕화면 레이어에 항상 표시됩니다",
    "Dauerhaft auf der Desktop-Ebene sichtbar",
    "Toujours visible sur le papier peint du bureau",
    "Siempre visible sobre el fondo de escritorio",
    "Всегда видна на уровне обоев рабочего стола",
  ],
  "右侧边缘滑出": ["右側邊緣滑出", "Right-Edge Slide-In", "右端スライド呼び出し", "오른쪽 가장자리 슬라이드", "Rechter Rand-Slide", "Glissement bord droit", "Deslizar borde derecho", "Вызов с правого края"],
  "隐藏侧滑提示条": ["隱藏側滑提示條", "Hide edge indicator", "サイドバーの目印を隠す", "가장자리 표시줄 숨기기", "Randmarkierung ausblenden", "Masquer la barre latérale d’indication", "Ocultar indicador lateral", "Скрыть индикатор у края"],
  "隐藏屏幕右侧的竖条，鼠标移至右边缘仍可唤出侧栏": [
    "隱藏螢幕右側的直條，滑鼠移至右邊緣仍可叫出側欄",
    "Hide the vertical bar. Move the pointer to the right edge to open the sidebar as usual.",
    "右端の縦線を隠しても、画面の右端にカーソルを移動するとサイドバーを開けます",
    "세로 막대를 숨겨도 마우스를 화면 오른쪽 끝으로 옮기면 사이드바가 열립니다",
    "Auch ohne den Balken öffnet sich die Seitenleiste, wenn du die Maus an den rechten Rand bewegst.",
    "Même sans la barre, placez le pointeur sur le bord droit pour ouvrir le panneau latéral.",
    "Aunque ocultes la línea, podrás abrir el panel moviendo el cursor al borde derecho.",
    "Даже если скрыть полоску, панель можно открыть, подведя курсор к правому краю экрана.",
  ],
  "其他软件遮挡或全屏运行时，鼠标移至屏幕最右侧边缘即刻唤出": [
    "其他軟體遮擋或全螢幕執行時，滑鼠移至螢幕最右側邊緣即刻喚出",
    "Move cursor to the right screen edge to slide out over other apps",
    "他アプリや全画面表示中でも画面右端へカーソル移動で呼び出し",
    "다른 창이나 전체 화면 위에 마우스를 오른쪽 끝으로 옮겨 호출",
    "Maus an den rechten Bildschirmrand bewegen, um über Apps einzublenden",
    "Déplacez le curseur au bord droit pour afficher par-dessus les apps",
    "Mueve el cursor al borde derecho para mostrar sobre otras apps",
    "Наведите курсор на правый край экрана для вызова поверх окон",
  ],
  "窗口遮挡或全屏应用下，鼠标移至屏幕最右侧呼出": [
    "視窗遮擋或全螢幕應用下，滑鼠移至螢幕最右側呼出",
    "Move cursor to the right screen edge to summon over windows",
    "画面右端にカーソルを移動して呼び出し",
    "마우스를 화면 오른쪽 끝으로 옮겨 호출",
    "Maus an den rechten Rand zum Einblenden",
    "Curseur au bord droit pour afficher",
    "Cursor al borde derecho para mostrar",
    "Курсор к правому краю для вызова",
  ],
  "游戏免打扰": ["遊戲免打擾", "Game Do Not Disturb", "ゲーム中おやすみモード", "게임 방해 금지", "Spielmodus (Nicht stören)", "Mode Jeu (Ne pas déranger)", "Modo Juego (No molestar)", "Игровой режим"],
  "全屏游戏时静默不呼出，普通全屏应用（浏览器 / IDE 等）照常弹出": [
    "全螢幕遊戲時靜默不喚出，普通全螢幕應用（瀏覽器 / IDE 等）照常彈出",
    "Stay silent in fullscreen games; normal fullscreen apps still work",
    "全画面ゲーム中は非反応、ブラウザや IDE では通常通り動作",
    "전체 화면 게임 시 무음 유지, 일반 전체 화면 앱에서는 정상 작동",
    "In Vollbildspielen stumm; normale Vollbild-Apps funktionieren normal",
    "Silencieux en jeu plein écran ; fonctionne dans les autres apps",
    "Silencioso en juegos a pantalla completa; normal en otras apps",
    "Не мешает в полноэкранных играх; работает в обычных приложениях",
  ],
  "全屏游戏时不自动呼出，普通全屏软件正常弹出": [
    "全螢幕遊戲時不自動喚出，普通全螢幕軟體正常彈出",
    "Ignore edge trigger during fullscreen games",
    "全画面ゲーム中は自動呼び出しを無効化",
    "전체 화면 게임 중 자동 호출 안 함",
    "In Vollbildspielen nicht automatisch einblenden",
    "Ne pas afficher pendant les jeux plein écran",
    "No activar durante juegos a pantalla completa",
    "Не вызывать в полноэкранных играх",
  ],
  "浮层收起": ["浮層收合", "Overlay Auto-Hide", "自動格納", "오버레이 자동 숨김", "Automatisches Ausblenden", "Masquage automatique", "Ocultado automático", "Автоскрытие"],
  "移出自动收起": ["移出自動收合", "Auto-Hide on Mouse Leave", "カーソル離脱で自動格納", "마우스 이탈 시 자동 숨김", "Bei Mausaustritt ausblenden", "Masquer en quittant", "Ocultar al salir el cursor", "Скрывать при уводе мыши"],
  "鼠标移出浮层面板区域后自动滑出隐藏": [
    "滑鼠移出浮層面板區域後自動滑出隱藏",
    "Automatically slide away when the cursor leaves the floating panel",
    "パネル領域からカーソルが離れると自動で格納",
    "마우스가 패널 영역을 벗어나면 자동으로 숨깁니다",
    "Blendet automatisch aus, wenn der Mauszeiger das Panel verlässt",
    "Masque automatiquement le panneau lorsque le curseur le quitte",
    "Oculta el panel automáticamente al salir el cursor",
    "Автоматически скрывать панель при уходе курсора",
  ],
  "鼠标移出浮层面板区域后自动滑出收起": [
    "滑鼠移出浮層面板區域後自動滑出收合",
    "Automatically slide away when cursor leaves the floating panel",
    "パネル領域からカーソルが離れると自動で格納",
    "마우스가 패널 영역을 벗어나면 자동으로 접힙니다",
    "Blendet automatisch aus, wenn der Mauszeiger das Panel verlässt",
    "Masque automatiquement le panneau lorsque le curseur le quitte",
    "Oculta el panel automáticamente al salir el cursor",
    "Автоматически скрывать панель при уходе курсора",
  ],
  "移出收起延迟": ["移出收合延遲", "Auto-Hide Delay", "自動格納までの遅延", "자동 숨김 지연", "Ausblend-Verzögerung", "Délai de masquage", "Retraso al ocultar", "Задержка скрытия"],
  "鼠标移出浮层面板后等待收起的缓冲时间（0 ~ 5 秒）": [
    "滑鼠移出浮層面板後等待收合的緩衝時間（0 ~ 5 秒）",
    "Grace period before sliding away after the cursor leaves (0–5s)",
    "カーソル離脱から格納までの待機時間（0〜5秒）",
    "마우스가 벗어난 후 숨기기 전 대기 시간 (0~5초)",
    "Wartezeit vor dem Ausblenden nach Mausaustritt (0–5 s)",
    "Délai avant le masquage après sortie du curseur (0–5 s)",
    "Tiempo de espera antes de ocultar tras salir el cursor (0–5 s)",
    "Задержка перед скрытием после ухода курсора (0–5 с)",
  ],

  // === Notifications Settings ===
  "开关与权限": ["開關與權限", "Toggles & Permissions", "オン/オフと権限", "스위치 및 권한", "Schalter & Rechte", "Options et droits", "Opciones y permisos", "Переключатели и права"],
  "开启通知提醒": ["開啟通知提醒", "Enable Notifications", "通知を有効にする", "알림 활성화", "Benachrichtigungen aktivieren", "Activer les notifications", "Activar notificaciones", "Включить уведомления"],
  "专注计时、提醒事项及插件全局通用横幅通知": [
    "專注計時、提醒事項及外掛全域通用橫幅通知",
    "Global banner alerts for Focus Timer, Reminders, and plugins",
    "集中タイマー・リマインダー・プラグインの共通バナー通知",
    "집중 타이머, 미리 알림 및 플러그인 공통 배너 알림",
    "Globale Banner für Fokus-Timer, Erinnerungen und Plugins",
    "Bannières globales pour minuteur, rappels et plugins",
    "Banners globales para temporizador, recordatorios y plugins",
    "Глобальные баннеры для таймера, напоминаний и плагинов",
  ],
  "设置 Windows 横幅": ["設定 Windows 橫幅","Windows banner settings","Windows バナー設定","Windows 배너 설정","Windows-Banner einstellen","Bannières Windows","Configurar banners de Windows","Настроить баннеры Windows"],
  "选择应用，关闭「显示通知横幅」，保留「在通知中心显示通知」。": ["選擇應用程式，關閉通知橫幅，保留通知中心顯示。","Select an app, disable banners and keep notifications in Notification Center.","アプリを選択し、バナーをオフにして通知センターへの表示をオンにします。","앱을 선택하고 배너는 끄고 알림 센터 표시는 유지하세요.","App auswählen, Banner deaktivieren und Benachrichtigungscenter aktiviert lassen.","Choisissez une application et désactivez les bannières sans désactiver le centre de notifications.","Selecciona una aplicación y desactiva los banners, manteniendo el centro de notificaciones.","Выберите приложение и отключите баннеры, оставив уведомления в центре уведомлений."],
  "收录系统通知": ["收錄系統通知","Collect system notifications","システム通知を収集","시스템 알림 수집","Systembenachrichtigungen sammeln","Collecter les notifications système","Recopilar notificaciones del sistema","Собирать системные уведомления"],
  "按应用分组收录，新消息由 MinusOne 提醒并从 Windows 通知中心移除，原生横幅可能短暂显示": ["按應用程式分組，MinusOne 提醒後移除 Windows 新通知，原生橫幅可能短暫顯示","Group by app. MinusOne shows new alerts and removes them from Windows. Native banners may briefly appear.","アプリ別に整理し、MinusOne で通知後に Windows から削除します。標準バナーが一瞬表示される場合があります。","앱별로 모아 MinusOne에서 알린 후 Windows에서 삭제합니다. 기본 배너가 잠시 보일 수 있습니다.","Nach App gruppieren. Neue Meldungen nach Anzeige in MinusOne aus Windows entfernen. Banner können kurz erscheinen.","Regrouper par application et retirer les alertes de Windows après affichage dans MinusOne. La bannière peut apparaître brièvement.","Agrupar por aplicación y retirar de Windows tras avisar en MinusOne. El aviso nativo puede aparecer brevemente.","Группировать по приложениям и удалять из Windows после показа в MinusOne. Баннер Windows может кратко появиться."],
  "显示通知详情": ["顯示通知詳情", "Show Notification Details", "通知の詳細を表示", "알림 상세 내용 표시", "Benachrichtigungsdetails zeigen", "Afficher les détails", "Mostrar detalles", "Показывать текст уведомлений"],
  "关闭后隐藏具体提醒正文内容，保护办公与投屏隐私": [
    "關閉後隱藏具體提醒正文內容，保護辦公與投屏隱私",
    "Hide message body text when off for privacy during screen sharing",
    "オフにすると本文を隠し、画面共有時のプライバシーを保護",
    "끄면 본문 내용을 숨겨 화면 공유 시 개인정보를 보호합니다",
    "Verbirgt Nachrichtentexte zum Schutz der Privatsphäre",
    "Masque le contenu des messages pour préserver votre confidentialité",
    "Oculta el cuerpo del mensaje para mayor privacidad",
    "Скрывать текст сообщений при демонстрации экрана",
  ],
  "关闭后隐藏具体提醒内容，保护办公与投屏隐私": [
    "關閉後隱藏具體提醒內容，保護辦公與投屏隱私",
    "Hide message body text when off for privacy",
    "オフにすると本文を隠してプライバシーを保護",
    "끄면 본문 내용을 숨깁니다",
    "Verbirgt Nachrichtentexte für mehr Privatsphäre",
    "Masque le contenu des messages",
    "Oculta el contenido del mensaje",
    "Скрывать текст сообщений",
  ],
  "展示与分组": ["展示與分組", "Display & Grouping", "表示とグループ", "표시 및 그룹", "Anzeige & Gruppen", "Affichage et groupes", "Visualización y grupos", "Показ и группировка"],
  "侧滑独立布局需开通 Pro 专业版": ["側滑獨立佈局需開通 Pro 專業版", "Independent sidebar layouts require Pro", "独立した配置にはProが必要です", "독립 배치에는 Pro가 필요합니다", "Separates Layout erfordert Pro", "Disposition indépendante réservée à Pro", "El diseño independiente requiere Pro", "Раздельная раскладка требует Pro"],
  "组件与列数": ["元件與欄數", "Widgets and columns", "ウィジェットと列数", "위젯 및 열", "Widgets und Spalten", "Widgets et colonnes", "Widgets y columnas", "Виджеты и столбцы"],
  "恢复默认排列": ["恢復預設排列", "Reset layout", "配置をリセット", "배치 초기화", "Layout zurücksetzen", "Réinitialiser", "Restablecer diseño", "Сбросить раскладку"],
  "恢复默认组件、尺寸和排列，保留插件数据": ["恢復預設元件、尺寸和排列，保留外掛資料", "Reset widgets, sizes and layout. Keep plugin data.", "データを残して初期配置とサイズを復元", "플러그인 데이터는 유지하고 배치와 크기를 복원합니다", "Layout und Größen zurücksetzen, Plugin-Daten behalten", "Rétablir les widgets et leur taille sans effacer les données", "Restablecer widgets y tamaños sin borrar datos", "Восстановить виджеты и размеры без удаления данных"],
  "已恢复默认排列": ["已恢復預設排列", "Layout restored", "配置を復元しました", "배치 복원됨", "Layout zurückgesetzt", "Disposition rétablie", "Diseño restaurado", "Раскладка восстановлена"],
  "排列保存失败": ["排列儲存失敗", "Could not save layout", "配置の保存に失敗しました", "배치 저장 실패", "Speichern fehlgeschlagen", "Échec de l’enregistrement", "No se guardó el diseño", "Не удалось сохранить раскладку"],
  "弹出位置": ["彈出位置", "Popup Position", "表示位置", "팝업 위치", "Position", "Position", "Posición", "Позиция"],
  "屏幕边缘独立通知悬浮卡片的停靠位置": [
    "螢幕邊緣獨立通知懸浮卡片的停靠位置",
    "Corner anchor for standalone floating notification cards",
    "独立通知カードの画面端表示位置",
    "독립 알림 플로팅 카드의 화면 표시 위치",
    "Position der schwebenden Benachrichtigungskarten",
    "Position des cartes de notification flottantes",
    "Posición de las tarjetas flotantes de notificación",
    "Расположение всплывающих карточек уведомлений",
  ],
  "左上角": ["左上角", "Top Left", "左上", "왼쪽 상단", "Oben links", "Haut gauche", "Arriba izquierda", "Сверху слева"],
  "左下角": ["左下角", "Bottom Left", "左下", "왼쪽 하단", "Unten links", "Bas gauche", "Abajo izquierda", "Снизу слева"],
  "右上角": ["右上角", "Top Right", "右上", "오른쪽 상단", "Oben rechts", "Haut droite", "Arriba derecha", "Сверху справа"],
  "右下角": ["右下角", "Bottom Right", "右下", "오른쪽 하단", "Unten rechts", "Bas droite", "Abajo derecha", "Снизу справа"],
  "悬停时长": ["懸停時長", "Stay Duration", "表示時間", "표시 시간", "Anzeigedauer", "Durée d'affichage", "Duración", "Длительность"],
  "通知自动淡出前的停留秒数（拉满为常驻手动关闭）": [
    "通知自動淡出前的停留秒數（拉滿為常駐手動關閉）",
    "Seconds before auto-dismiss (max = stay until manually closed)",
    "自動で消えるまでの秒数（最大で手動終了まで常駐）",
    "자동 닫힘까지의 초 (최대치 = 수동으로 닫을 때까지 유지)",
    "Sekunden bis zum Ausblenden (Max = bleibt bis zum Schließen)",
    "Secondes avant disparition (max = fermeture manuelle)",
    "Segundos antes de ocultarse (máximo = cierre manual)",
    "Секунд до скрытия (максимум — закрывать вручную)",
  ],
  "通知分组数量": ["通知分組數量", "Max Notification Groups", "通知グループ数上限", "최대 알림 그룹 수", "Max. Gruppen", "Groupes max.", "Grupos máx.", "Макс. групп"],
  "面板通知区同时展示的应用分组数量上限（2 ~ 5 组）": [
    "面板通知區同時展示的應用分組數量上限（2 ~ 5 組）",
    "Max app notification groups shown simultaneously (2–5)",
    "同時に表示するアプリ通知グループの上限（2〜5件）",
    "동시에 표시할 앱 알림 그룹 최대 수 (2~5개)",
    "Maximale gleichzeitig angezeigte App-Gruppen (2–5)",
    "Nombre maximal de groupes affichés en même temps (2–5)",
    "Máximo de grupos mostrados a la vez (2–5)",
    "Макс. одновременно показанных групп (2–5)",
  ],
  "分组展开方式": ["分組展開方式", "Group Expand Mode", "グループ展開方式", "그룹 펼치기 방식", "Gruppen-Erweiterung", "Ouverture des groupes", "Expansión de grupos", "Раскрытие групп"],
  "点击展开多个应用通知分组时的互斥或并存行为": [
    "點擊展開多個應用通知分組時的互斥或並存行為",
    "Allow only one expanded group at a time or multiple",
    "複数グループを同時に展開するか1つだけ展開するか",
    "여러 알림 그룹을 하나씩 또는 동시에 펼치기",
    "Nur eine Gruppe gleichzeitig oder mehrere öffnen",
    "Ouvrir un seul groupe à la fois ou plusieurs",
    "Expandir un solo grupo a la vez o varios",
    "Раскрывать по одной группе или несколько сразу",
  ],
  "只展开一组": ["只展開一組", "Single", "1つのみ", "하나만 펼치기", "Einzeln", "Un seul", "Solo uno", "По одной"],
  "各自展开": ["各自展開", "Multiple", "複数展開", "각각 펼치기", "Mehrere", "Plusieurs", "Varios", "Несколько"],
  "预览通知": ["預覽通知", "Test Notification", "テスト通知", "알림 미리보기", "Test-Hinweis", "Tester", "Probar aviso", "Тест"],
  "打开系统权限": ["開啟系統權限", "Open Windows Settings", "システム権限を開く", "시스템 권한 열기", "Systemrechte öffnen", "Ouvrir les droits", "Abrir permisos", "Открыть права"],
  "点击前往系统设置开启": ["點擊前往系統設定開啟", "Click to enable in Windows Settings", "システム設定で有効にする", "시스템 설정에서 켜기", "In Windows-Einstellungen aktivieren", "Activer dans Windows", "Activar en Windows", "Включить в Windows"],
  "Windows 已关闭「用户通知访问权限」，请点击右侧按钮在系统设置中开启": [
    "Windows 已關閉「使用者通知存取權限」，請點擊右側按鈕在系統設定中開啟",
    "Windows Notification Access is off. Click the button on the right to enable it.",
    "Windows の「ユーザー通知アクセス」がオフです。右のボタンから有効にしてください。",
    "Windows 알림 액세스가 꺼져 있습니다. 오른쪽 버튼을 눌러 설정에서 켜주세요.",
    "Windows-Benachrichtigungszugriff ist aus. Rechts aktivieren.",
    "L'accès aux notifications Windows est désactivé. Activez-le à droite.",
    "El acceso a notificaciones de Windows está desactivado. Actívalo a la derecha.",
    "Доступ к уведомлениям Windows отключён. Включите его справа.",
  ],

  // === Data & About ===
  "本地数据与反馈": ["本機資料與回饋", "Local Data & Feedback", "ローカルデータとフィードバック", "로컬 데이터 및 피드백", "Lokale Daten & Feedback", "Données et retours", "Datos y comentarios", "Данные и отзывы"],
  "插件目录": ["外掛目錄", "Plugins Folder", "プラグインフォルダ", "플러그인 폴더", "Plugin-Ordner", "Dossier plugins", "Carpeta de plugins", "Папка плагинов"],
  "打开目录": ["開啟目錄", "Open Folder", "フォルダを開く", "폴더 열기", "Ordner öffnen", "Ouvrir le dossier", "Abrir carpeta", "Открыть папку"],
  "运行日志": ["執行記錄", "Runtime Log", "実行ログ", "실행 로그", "Protokolldatei", "Journal", "Registro", "Журнал"],
  "定位日志文件": ["定位記錄檔", "Locate Log", "ログを表示", "로그 위치 열기", "Protokoll zeigen", "Ouvrir le journal", "Ver registro", "Показать журнал"],
  "仅在出现异常或性能告警时懒落盘，日常使用零磁盘写入": [
    "僅在出現異常或效能告警時懶落盤，日常使用零磁碟寫入",
    "Written lazily only on errors or performance warnings; zero disk writes normally",
    "エラーや警告発生時のみ出力。通常使用時はディスク書き込みゼロ",
    "오류나 성능 경고 시에만 기록되며 평상시 디스크 쓰기가 없습니다",
    "Wird nur bei Fehlern/Warnungen geschrieben; im Alltag null Schreibzugriffe",
    "Écrit uniquement en cas d'erreur ; zéro écriture disque au quotidien",
    "Solo se escribe ante errores o alertas; cero escrituras en uso normal",
    "Записывается только при ошибках; в обычной работе без записи на диск",
  ],
  "问题与建议反馈": ["問題與建議回饋", "Feedback & Issues", "フィードバック", "문의 및 피드백", "Feedback & Fehler", "Commentaires", "Comentarios", "Обратная связь"],
  "提交反馈 ↗": ["提交回饋 ↗", "Send Feedback ↗", "送信 ↗", "피드백 보내기 ↗", "Feedback ↗", "Envoyer ↗", "Enviar ↗", "Отправить ↗"],
  "自动复制环境信息与最近日志，跳转至 Gitee Issues": [
    "自動複製環境資訊與最近記錄，跳轉至 Gitee Issues",
    "Copies environment info & recent logs and opens Gitee Issues",
    "環境情報と最新ログをコピーし Gitee Issues を開きます",
    "환경 정보와 최근 로그를 복사하고 Gitee Issues로 이동합니다",
    "Kopiert Systeminfos & Logs und öffnet Gitee Issues",
    "Copie les infos système et journaux puis ouvre Gitee Issues",
    "Copia información del sistema y registros y abre Gitee Issues",
    "Копирует данные системы и журнал и открывает Gitee Issues",
  ],
  "自动复制环境与运行日志，跳转至 Gitee Issues": [
    "自動複製環境與執行記錄，跳轉至 Gitee Issues",
    "Copies environment info & logs and opens Gitee Issues",
    "環境情報とログをコピーし Gitee Issues を開きます",
    "환경 정보와 로그를 복사하고 Gitee Issues로 이동합니다",
    "Kopiert Systeminfos & Logs und öffnet Gitee Issues",
    "Copie les infos et journaux puis ouvre Gitee Issues",
    "Copia información y registros y abre Gitee Issues",
    "Копирует данные и журнал и открывает Gitee Issues",
  ],
  "关于应用": ["關於應用", "About", "アプリについて", "앱 정보", "Über die App", "À propos", "Acerca de", "О программе"],
  "基于 PolyForm Noncommercial License 1.0.0 非商用源码公开协议发布，所有个人数据 100% 本地存储": [
    "基於 PolyForm Noncommercial License 1.0.0 非商用原始碼公開協議發布，所有個人資料 100% 本機儲存",
    "Released under PolyForm Noncommercial License 1.0.0. All personal data stays 100% local.",
    "PolyForm Noncommercial License 1.0.0 で公開。個人データはすべてローカル保存。",
    "PolyForm Noncommercial License 1.0.0으로 배포되며 모든 개인 데이터는 100% 로컬에 저장됩니다.",
    "Veröffentlicht unter PolyForm Noncommercial 1.0.0. Alle Daten bleiben zu 100 % lokal.",
    "Publié sous licence PolyForm Noncommercial 1.0.0. Toutes vos données restent locales.",
    "Publicado bajo PolyForm Noncommercial 1.0.0. Todos los datos son 100 % locales.",
    "Лицензия PolyForm Noncommercial 1.0.0. Все личные данные хранятся локально.",
  ],

  // === Pro License Modal & Perks ===
  "解锁 Pro 专业版": ["解鎖 Pro 專業版", "Unlock Pro", "Pro 版を解除", "Pro 버전 잠금 해제", "Pro freischalten", "Débloquer Pro", "Desbloquear Pro", "Разблокировать Pro"],
  "获取 Pro 激活码与支持": ["取得 Pro 啟用碼與支援", "Get Pro License & Support", "Pro ライセンスとサポート", "Pro 활성화 코드 및 지원", "Pro-Lizenz & Support", "Licence Pro et support", "Licencia Pro y soporte", "Лицензия Pro и поддержка"],
  "Pro 专业版解锁权益": ["Pro 專業版解鎖權益", "Pro Benefits", "Pro 版の特典", "Pro 버전 혜택", "Pro-Vorteile", "Avantages Pro", "Ventajas Pro", "Преимущества Pro"],
  "4 列及以上多列扩展": ["4 欄及以上多欄擴展", "4+ Grid Columns", "4列以上のグリッド拡張", "4열 이상 멀티 컬럼 확장", "4+ Spalten", "4+ colonnes", "4+ columnas", "4+ колонок"],
  "底部操作栏自动隐藏": ["底部操作列自動隱藏", "Auto-Hide Bottom Bar", "下部バー自動非表示", "하단 바 자동 숨김", "Untere Leiste ausblenden", "Masquer barre inférieure", "Auto-ocultar barra inferior", "Автоскрытие нижней панели"],
  "1 ~ 5 秒自定义监控采样": ["1 ~ 5 秒自訂監控取樣", "1–5s Custom Telemetry", "1〜5秒の監視間隔設定", "1~5초 모니터링 주기", "1–5s Abtastrate", "Échantillonnage 1–5 s", "Muestreo 1–5 s", "Опрос 1–5 с"],
  "0 ~ 5 秒移出收起延迟": ["0 ~ 5 秒移出收合延遲", "0–5s Auto-Hide Delay", "0〜5秒の格納遅延", "0~5초 숨김 지연", "0–5s Ausblend-Delay", "Délai de masquage 0–5 s", "Retraso 0–5 s", "Задержка 0–5 с"],
  "赞赏": ["贊賞", "Sponsor", "支援", "후원", "Spenden", "Soutenir", "Apoyar", "Поддержать"],
  "作者": ["作者", "Author", "作者", "개발자", "Autor", "Auteur", "Autor", "Автор"],
  "入群": ["入群", "Group", "コミュニティ", "커뮤니티", "Gruppe", "Groupe", "Grupo", "Чат"],
  "收款码": ["收款碼", "Donate QR", "支援 QR", "후원 QR", "Spenden-QR", "QR Don", "QR Donar", "QR Донат"],
  "作者码": ["作者碼", "Author QR", "作者 QR", "개발자 QR", "Autor-QR", "QR Auteur", "QR Autor", "QR Автор"],
  "入群码": ["入群碼", "Group QR", "グループ QR", "그룹 QR", "Gruppen-QR", "QR Groupe", "QR Grupo", "QR Чат"],
  "激活": ["啟用", "Activate", "認証", "활성화", "Aktivieren", "Activer", "Activar", "Активировать"],
  "取消": ["取消", "Cancel", "キャンセル", "취소", "Abbrechen", "Annuler", "Cancelar", "Отмена"],
  "确定": ["確定", "OK", "OK", "확인", "OK", "OK", "Aceptar", "ОК"],
  "完成": ["完成", "Done", "完了", "완료", "Fertig", "Terminé", "Listo", "Готово"],
  "关闭": ["關閉", "Close", "閉じる", "닫기", "Schließen", "Fermer", "Cerrar", "Закрыть"],
  "保存": ["儲存", "Save", "保存", "저장", "Speichern", "Enregistrer", "Guardar", "Сохранить"],
  "重置": ["重設", "Reset", "リセット", "초기화", "Zurücksetzen", "Réinitialiser", "Restablecer", "Сброс"],
  "清空": ["清空", "Clear", "クリア", "지우기", "Leeren", "Effacer", "Vaciar", "Очистить"],
  "刷新": ["重新整理", "Refresh", "更新", "새로고침", "Aktualisieren", "Actualiser", "Actualizar", "Обновить"],
  "添加": ["新增", "Add", "追加", "추가", "Hinzufügen", "Ajouter", "Añadir", "Добавить"],
  "删除": ["刪除", "Delete", "削除", "삭제", "Löschen", "Supprimer", "Eliminar", "Удалить"],
  "编辑": ["編輯", "Edit", "編集", "편집", "Bearbeiten", "Éditer", "Editar", "Изменить"],
  "打开": ["開啟", "Open", "開く", "열기", "Öffnen", "Ouvrir", "Abrir", "Открыть"],
  "复制": ["複製", "Copy", "コピー", "복사", "Kopieren", "Copier", "Copiar", "Копировать"],
  "已复制": ["已複製", "Copied", "コピーしました", "복사됨", "Kopiert", "Copié", "Copiado", "Скопировано"],
  "开": ["開", "On", "オン", "켜짐", "Ein", "Activé", "Sí", "Вкл"],
  "关": ["關", "Off", "オフ", "꺼짐", "Aus", "Désactivé", "No", "Выкл"],
  "收起": ["收合", "Collapse", "折りたたむ", "접기", "Einklappen", "Réduire", "Contraer", "Свернуть"],
  "展开": ["展開", "Expand", "展開", "펼치기", "Ausklappen", "Développer", "Expandir", "Развернуть"],
  "选择": ["選擇", "Choose", "選択", "선택", "Wählen", "Choisir", "Elegir", "Выбрать"],
  "更改": ["變更", "Change", "変更", "변경", "Ändern", "Modifier", "Cambiar", "Изменить"],
  "同步": ["同步", "Sync", "同期", "동기화", "Sync", "Synchro", "Sincronizar", "Синхр."],
  "一键清除": ["一鍵清除", "Clear All", "すべて消去", "모두 지우기", "Alle löschen", "Tout effacer", "Borrar todo", "Очистить всё"],
  "分享搭配与反馈建议": ["分享搭配與回饋建議", "Share setups & feedback", "設定共有・フィードバック", "설정 공유 및 피드백", "Setups & Feedback teilen", "Partager et donner un avis", "Compartir y opinar", "Отзывы и идеи"],
  "微信扫码赞赏后联系作者获取激活码，把整串粘贴到下面即可。激活一次永久有效，绑定本机。": [
    "微信掃碼贊賞後聯繫作者取得啟用碼，把整串貼到下面即可。啟用一次永久有效，綁定本機。",
    "Scan to sponsor, contact the author for your activation code, and paste it below. Lifetime license bound to this PC.",
    "支援後に作者から認証コードを受け取り下に貼り付けてください。永久有効（本機紐付け）。",
    "후원 후 개발자에게 받은 활성화 코드를 아래에 붙여넣으세요. 영구 유효하며 이 PC에 귀속됩니다.",
    "Nach Spende Aktivierungscode vom Autor unten einfügen. Lebenslang gültig für diesen PC.",
    "Collez votre code d'activation ci-dessous. Licence à vie liée à ce PC.",
    "Pega tu código de activación abajo. Licencia vitalicia vinculada a este PC.",
    "Вставьте код активации ниже. Пожизненная лицензия для этого ПК.",
  ],
  "微信扫码赞赏后联系作者获取激活码，粘贴至下方即可离线激活。": [
    "微信掃碼贊賞後聯繫作者取得啟用碼，貼至下方即可離線啟用。",
    "Paste your activation code below to activate offline.",
    "認証コードを下に貼り付けてオフライン認証できます。",
    "활성화 코드를 아래에 붙여넣어 오프라인으로 인증하세요.",
    "Aktivierungscode unten einfügen zur Offline-Aktivierung.",
    "Collez le code ci-dessous pour activer hors ligne.",
    "Pega el código abajo para activar sin conexión.",
    "Вставьте код ниже для офлайн-активации.",
  ],

  // === Main Panel / Edit Mode / Widget Library ===
  "组件库": ["元件庫", "Widget Library", "ウィジェット一覧", "위젯 라이브러리", "Widget-Bibliothek", "Bibliothèque", "Widgets", "Библиотека"],
  "添加组件": ["新增元件", "Add Widget", "ウィジェット追加", "위젯 추가", "Widget hinzufügen", "Ajouter un widget", "Añadir widget", "Добавить виджет"],
  "添加小组件": ["新增小元件", "Add Widget", "ウィジェット追加", "위젯 추가", "Widget hinzufügen", "Ajouter un widget", "Añadir widget", "Добавить виджет"],
  "细": ["細", "Slim", "細", "슬림", "Schmal", "Fin", "Fino", "Узкий"],
  "小": ["小", "Small", "小", "소", "Klein", "Petit", "Pequeño", "Малый"],
  "中": ["中", "Medium", "中", "중", "Mittel", "Moyen", "Mediano", "Средний"],
  "大": ["大", "Large", "大", "대", "Groß", "Grand", "Grande", "Большой"],
  "已添加": ["已新增", "Added", "追加済み", "추가됨", "Hinzugefügt", "Ajouté", "Añadido", "Добавлено"],
  "可多开": ["可多開", "Multi", "複数可", "다중 가능", "Mehrfach", "Multiple", "Múltiple", "Несколько"],
  "插件加载失败": ["外掛載入失敗", "Plugin failed to load", "プラグイン読み込み失敗", "플러그인 로드 실패", "Plugin-Ladefehler", "Échec du plugin", "Error al cargar plugin", "Ошибка загрузки плагина"],
  "编辑布局": ["編輯版面", "Edit Layout", "レイアウト編集", "레이아웃 편집", "Layout bearbeiten", "Éditer la disposition", "Editar diseño", "Изменить макет"],
  "完成编辑": ["完成編輯", "Done Editing", "編集完了", "편집 완료", "Bearbeitung beenden", "Terminer l'édition", "Finalizar edición", "Готово"],
  "拖拽排序 · 拖动右下角缩放": ["拖曳排序 · 拖動右下角縮放", "Drag to reorder · Drag corner to resize", "ドラッグで並べ替え・角でサイズ変更", "드래그로 정렬 · 모서리로 크기 조절", "Ziehen zum Sortieren · Ecke für Größe", "Glisser pour trier · Coin pour taille", "Arrastra para ordenar · Esquina para tamaño", "Перетаскивайте для сортировки · Угол — размер"],
  "拖拽排序 · 点击右上角切换尺寸": ["拖曳排序 · 點擊右上角切換尺寸", "Drag to reorder · Click badge to resize", "ドラッグで並べ替え・クリックでサイズ変更", "드래그로 정렬 · 클릭으로 크기 전환", "Ziehen zum Sortieren · Klick für Größe", "Glisser pour trier · Clic pour taille", "Arrastra para ordenar · Clic para tamaño", "Перетаскивайте · Клик для размера"],

  // === Notifications ===
  "通知提醒": ["通知提醒", "Notification", "通知", "알림", "Benachrichtigung", "Notification", "Notificación", "Уведомление"],
  "系统通知": ["系統通知", "System Notification", "システム通知", "시스템 알림", "Systembenachrichtigung", "Notification système", "Notificación del sistema", "Системное уведомление"],
  "关闭通知": ["關閉通知", "Dismiss", "通知を閉じる", "알림 닫기", "Schließen", "Fermer", "Cerrar", "Закрыть"],
  "关闭该组通知": ["關閉該組通知", "Dismiss group", "このグループを閉じる", "이 그룹 닫기", "Gruppe schließen", "Fermer le groupe", "Cerrar grupo", "Закрыть группу"],
  "刚刚": ["剛剛", "Just now", "たった今", "방금", "Gerade eben", "À l'instant", "Ahora mismo", "Только что"],
  "待办提醒": ["待辦提醒", "Reminder", "リマインダー", "할 일 알림", "Erinnerung", "Rappel", "Recordatorio", "Напоминание"],
  "内容已隐藏": ["內容已隱藏", "Content hidden", "内容は非表示です", "내용 숨겨짐", "Inhalt verborgen", "Contenu masqué", "Contenido oculto", "Содержимое скрыто"],
  "收到一条新通知": ["收到一條新通知", "New notification received", "新しい通知があります", "새 알림이 도착했습니다", "Neue Benachrichtigung", "Nouvelle notification", "Nueva notificación", "Новое уведомление"],

  // === Capture Editor & Pin ===
  "标注和输出": ["標註和輸出", "Annotate & Export", "注釈と出力", "주석 및 내보내기", "Bearbeiten & Export", "Annoter et exporter", "Anotar y exportar", "Аннотация и экспорт"],
  "画笔": ["畫筆", "Pen", "ペン", "펜", "Stift", "Stylo", "Lápiz", "Карандаш"],
  "箭头": ["箭頭", "Arrow", "矢印", "화살표", "Pfeil", "Flèche", "Flecha", "Стрелка"],
  "矩形": ["矩形", "Rectangle", "四角形", "사각형", "Rechteck", "Rectangle", "Rectángulo", "Прямоугольник"],
  "文字": ["文字", "Text", "テキスト", "텍스트", "Text", "Texte", "Texto", "Текст"],
  "马赛克": ["馬賽克", "Mosaic", "モザイク", "모자이크", "Mosaik", "Mosaïque", "Mosaico", "Мозаика"],
  "撤销": ["復原", "Undo", "元に戻す", "실행 취소", "Rückgängig", "Annuler", "Deshacer", "Отменить"],
  "撤销 (Ctrl+Z)": ["復原 (Ctrl+Z)", "Undo (Ctrl+Z)", "元に戻す (Ctrl+Z)", "실행 취소 (Ctrl+Z)", "Rückgängig (Ctrl+Z)", "Annuler (Ctrl+Z)", "Deshacer (Ctrl+Z)", "Отменить (Ctrl+Z)"],
  "复制 (Ctrl+C)": ["複製 (Ctrl+C)", "Copy (Ctrl+C)", "コピー (Ctrl+C)", "복사 (Ctrl+C)", "Kopieren (Ctrl+C)", "Copier (Ctrl+C)", "Copiar (Ctrl+C)", "Копировать (Ctrl+C)"],
  "保存 (Ctrl+S)": ["儲存 (Ctrl+S)", "Save (Ctrl+S)", "保存 (Ctrl+S)", "저장 (Ctrl+S)", "Speichern (Ctrl+S)", "Enregistrer (Ctrl+S)", "Guardar (Ctrl+S)", "Сохранить (Ctrl+S)"],
  "固定到桌面": ["固定到桌面", "Pin to Desktop", "デスクトップにピン留め", "바탕화면에 고정", "Anheften", "Épingler", "Fijar", "Закрепить"],
  "固定到桌面 (Ctrl+T)": ["固定到桌面 (Ctrl+T)", "Pin to Desktop (Ctrl+T)", "ピン留め (Ctrl+T)", "고정 (Ctrl+T)", "Anheften (Ctrl+T)", "Épingler (Ctrl+T)", "Fijar (Ctrl+T)", "Закрепить (Ctrl+T)"],
  "关闭 (Esc)": ["關閉 (Esc)", "Close (Esc)", "閉じる (Esc)", "닫기 (Esc)", "Schließen (Esc)", "Fermer (Esc)", "Cerrar (Esc)", "Закрыть (Esc)"],
  "窗口置顶": ["視窗置頂", "Always on Top", "常に手前に表示", "항상 위에 표시", "Immer im Vordergrund", "Toujours au premier plan", "Siempre visible", "Поверх всех окон"],
  "取消置顶": ["取消置頂", "Unpin Top", "最前面を解除", "고정 해제", "Nicht mehr oben", "Détacher", "Desfijar", "Открепить"],
  "拖动标题栏 · 滚轮缩放": ["拖動標題列 · 滾輪縮放", "Drag bar · Scroll to zoom", "ドラッグで移動・ホイールで拡大縮小", "드래그 이동 · 휠 확대/축소", "Leiste ziehen · Rad zum Zoomen", "Glisser · Molette pour zoomer", "Arrastrar · Rueda para zoom", "Тяните · Колесо для масштаба"],
  "标注文字": ["標註文字", "Annotation text", "テキスト入力", "주석 텍스트", "Text", "Texte", "Texto", "Текст"],
  "标注颜色": ["標註顏色", "Color", "色", "색상", "Farbe", "Couleur", "Color", "Цвет"],

  // === Common Plugin Texts ===
  // Clock & Calendar
  "秒表": ["碼錶", "Stopwatch", "ストップウォッチ", "스톱워치", "Stoppuhr", "Chronomètre", "Cronómetro", "Секундомер"],
  "世界时钟": ["世界時鐘", "World Clock", "世界時計", "세계 시계", "Weltuhr", "Horloge mondiale", "Reloj mundial", "Мировое время"],
  "开始": ["開始", "Start", "開始", "시작", "Start", "Démarrer", "Iniciar", "Старт"],
  "暂停": ["暫停", "Pause", "一時停止", "일시정지", "Pause", "Pause", "Pausa", "Пауза"],
  "继续": ["繼續", "Resume", "再開", "계속", "Weiter", "Reprendre", "Reanudar", "Продолжить"],
  "计次": ["計次", "Lap", "ラップ", "랩", "Runde", "Tour", "Vuelta", "Круг"],
  "清零": ["歸零", "Clear", "クリア", "초기화", "Null", "Zéro", "Cero", "Сброс"],
  "点击开始": ["點擊開始", "Click to start", "クリックで開始", "클릭하여 시작", "Zum Starten klicken", "Cliquer pour démarrer", "Clic para iniciar", "Нажмите для старта"],
  "今": ["今", "Today", "今日", "오늘", "Heute", "Auj.", "Hoy", "Сег."],
  "今天": ["今天", "Today", "今日", "오늘", "Heute", "Aujourd'hui", "Hoy", "Сегодня"],
  "明天": ["明天", "Tomorrow", "明日", "내일", "Morgen", "Demain", "Mañana", "Завтра"],
  "休": ["休", "Off", "休", "휴", "Frei", "Férié", "Fest.", "Вых"],
  "班": ["班", "Work", "出", "근", "Arb.", "Trav.", "Lab.", "Раб"],
  "订阅": ["訂閱", "Subscribe", "購読", "구독", "Abo", "S'abonner", "Suscribir", "Подписка"],
  "订阅日历": ["訂閱行事曆", "Calendar Subscription", "カレンダー購読", "캘린더 구독", "Kalender-Abo", "Abonnement", "Suscripción", "Подписка"],
  "日历订阅 (.ics)": ["行事曆訂閱 (.ics)", "Calendar (.ics)", "カレンダー購読 (.ics)", "캘린더 구독 (.ics)", "Kalender (.ics)", "Calendrier (.ics)", "Calendario (.ics)", "Календарь (.ics)"],
  "近期暂无节假日日程": ["近期暫無節假日日程", "No upcoming holidays", "直近の祝日はありません", "예정된 공휴일이 없습니다", "Keine bevorstehenden Feiertage", "Aucun jour férié à venir", "Sin festivos próximos", "Ближайших праздников нет"],
  "一": ["一", "Mo", "月", "월", "Mo", "Lu", "Lu", "Пн"],
  "二": ["二", "Tu", "火", "화", "Di", "Ma", "Ma", "Вт"],
  "三": ["三", "We", "水", "수", "Mi", "Me", "Mi", "Ср"],
  "四": ["四", "Th", "木", "목", "Do", "Je", "Ju", "Чт"],
  "五": ["五", "Fr", "金", "금", "Fr", "Ve", "Vi", "Пт"],
  "六": ["六", "Sa", "土", "토", "Sa", "Sa", "Sá", "Сб"],
  "日": ["日", "Su", "日", "일", "So", "Di", "Do", "Вс"],

  // Weather
  "湿度": ["濕度", "Humidity", "湿度", "습도", "Luftfeuchte", "Humidité", "Humedad", "Влажность"],
  "晴": ["晴", "Clear", "晴れ", "맑음", "Klar", "Ensoleillé", "Despejado", "Ясно"],
  "多云": ["多雲", "Cloudy", "曇り", "구름 많음", "Bewölkt", "Nuageux", "Nublado", "Облачно"],
  "阴": ["陰", "Overcast", "くもり", "흐림", "Bedeckt", "Couvert", "Cubierto", "Пасмурно"],
  "小雨": ["小雨", "Light Rain", "小雨", "약한 비", "Leichter Regen", "Pluie légère", "Lluvia ligera", "Небольшой дождь"],
  "中雨": ["中雨", "Rain", "雨", "비", "Regen", "Pluie", "Lluvia", "Дождь"],
  "大雨": ["大雨", "Heavy Rain", "大雨", "폭우", "Starker Regen", "Forte pluie", "Lluvia fuerte", "Сильный дождь"],
  "雷阵雨": ["雷陣雨", "Thunderstorm", "雷雨", "뇌우", "Gewitter", "Orage", "Tormenta", "Гроза"],
  "小雪": ["小雪", "Light Snow", "小雪", "약한 눈", "Leichter Schnee", "Neige légère", "Nieve ligera", "Небольшой снег"],
  "大雪": ["大雪", "Heavy Snow", "大雪", "폭설", "Starker Schnee", "Forte neige", "Nieve fuerte", "Сильный снег"],
  "雾": ["霧", "Fog", "霧", "안개", "Nebel", "Brouillard", "Niebla", "Туман"],
  "霾": ["霾", "Haze", "もや", "연무", "Dunst", "Brume", "Calima", "Дымка"],
  "搜索中...": ["搜尋中...", "Searching...", "検索中...", "검색 중...", "Suche...", "Recherche...", "Buscando...", "Поиск..."],
  "未找到匹配城市": ["未找到符合城市", "No matching city found", "一致する都市が見つかりません", "일치하는 도시를 찾을 수 없습니다", "Keine passende Stadt gefunden", "Aucune ville trouvée", "No se encontró ninguna ciudad", "Город не найден"],
  "输入城市名称（如 龙岗）或经纬度搜索": [
    "輸入城市名稱或經緯度搜尋",
    "Search city name or coordinates",
    "都市名または緯度経度で検索",
    "도시 이름 또는 좌표 검색",
    "Stadtname oder Koordinaten suchen",
    "Rechercher une ville ou coordonnées",
    "Buscar ciudad o coordenadas",
    "Поиск города или координат",
  ],
  "点击刷新天气": ["點擊重新整理天氣", "Click to refresh weather", "クリックで天気を更新", "클릭하여 날씨 새로고침", "Klicken zum Aktualisieren", "Cliquer pour actualiser", "Clic para actualizar", "Обновить погоду"],

  // SysMon & Battery
  "内存": ["記憶體", "RAM", "メモリ", "메모리", "RAM", "RAM", "RAM", "ОЗУ"],
  "磁盘": ["磁碟", "Disk", "ディスク", "디스크", "Datenträger", "Disque", "Disco", "Диск"],
  "网络": ["網路", "Network", "ネットワーク", "네트워크", "Netzwerk", "Réseau", "Red", "Сеть"],
  "本机": ["本機", "This PC", "この PC", "이 PC", "Dieser PC", "Ce PC", "Este PC", "Этот ПК"],
  "本机电源": ["本機電源", "PC Power", "PC 電源", "PC 전원", "PC-Strom", "Alimentation", "Energía PC", "Питание ПК"],
  "本机电池": ["本機電池", "PC Battery", "PC バッテリー", "PC 배터리", "PC-Akku", "Batterie PC", "Batería PC", "Батарея ПК"],
  "充电中": ["充電中", "Charging", "充電中", "충전 중", "Lädt", "En charge", "Cargando", "Зарядка"],
  "充电仓": ["充電倉", "Case", "ケース", "케이스", "Case", "Boîtier", "Estuche", "Кейс"],
  "左耳": ["左耳", "Left", "左", "왼쪽", "Links", "Gauche", "Izq.", "Лев."],
  "右耳": ["右耳", "Right", "右", "오른쪽", "Rechts", "Droite", "Der.", "Прав."],

  // Focus Timer
  "开始专注": ["開始專注", "Start Focus", "集中を開始", "집중 시작", "Fokus starten", "Démarrer", "Iniciar enfoque", "Начать фокус"],
  "专注中": ["專注中", "Focusing", "集中中", "집중 중", "Fokussiert", "En cours", "Enfocado", "Фокус"],
  "短休息": ["短休息", "Short Break", "小休憩", "짧은 휴식", "Kurze Pause", "Pause courte", "Descanso corto", "Перерыв"],
  "长休息": ["長休息", "Long Break", "長休憩", "긴 휴식", "Lange Pause", "Pause longue", "Descanso largo", "Длинный перерыв"],
  "短休 / 长休": ["短休 / 長休", "Short / Long Break", "小休憩 / 長休憩", "짧은 / 긴 휴식", "Kurze / Lange Pause", "Pause courte / longue", "Descanso corto / largo", "Короткий / длинный"],
  "跳过": ["略過", "Skip", "スキップ", "건너뛰기", "Überspringen", "Passer", "Omitir", "Пропустить"],
  "番茄专注与休息设置": ["番茄專注與休息設定", "Pomodoro Settings", "ポモドーロ設定", "포모도로 설정", "Pomodoro-Einstellungen", "Paramètres Pomodoro", "Ajustes Pomodoro", "Настройки Помодоро"],
  "自动下一段：关": ["自動下一段：關", "Auto-next: Off", "自動次へ：オフ", "자동 다음: 끔", "Auto-Weiter: Aus", "Suivant auto : Non", "Auto-siguiente: No", "Автопереход: Выкл"],
  "自动下一段：开": ["自動下一段：開", "Auto-next: On", "自動次へ：オン", "자동 다음: 켬", "Auto-Weiter: Ein", "Suivant auto : Oui", "Auto-siguiente: Sí", "Автопереход: Вкл"],

  // Notes, Reminders, QuickLinks, Shortcuts, Photos
  "记点什么...": ["記點什麼...", "Write a note...", "メモを入力...", "메모를 입력하세요...", "Notiz schreiben...", "Écrire une note...", "Escribe una nota...", "Напишите заметку..."],
  "暂无提醒事项": ["暫無提醒事項", "No reminders yet", "リマインダーはありません", "등록된 알림이 없습니다", "Keine Erinnerungen", "Aucun rappel", "Sin recordatorios", "Нет напоминаний"],
  "添加待办...": ["新增待辦...", "Add reminder...", "リマインダーを追加...", "할 일 추가...", "Erinnerung hinzufügen...", "Ajouter un rappel...", "Añadir recordatorio...", "Добавить задачу..."],
  "终端": ["終端機", "Terminal", "ターミナル", "터미널", "Terminal", "Terminal", "Terminal", "Терминал"],
  "资源管理器": ["檔案總管", "Explorer", "エクスプローラー", "탐색기", "Explorer", "Explorateur", "Explorador", "Проводник"],
  "记事本": ["記事本", "Notepad", "メモ帳", "메모장", "Editor", "Bloc-notes", "Bloc de notas", "Блокнот"],
  "单图": ["單圖", "Single", "単一", "단일", "Einzel", "Unique", "Única", "Одно"],
  "换位": ["換位", "Swap", "入替", "교체", "Tauschen", "Échanger", "Cambiar", "Поменять"],
  "目录": ["目錄", "Folder", "フォルダ", "폴더", "Ordner", "Dossier", "Carpeta", "Папка"],
  "设目录": ["設目錄", "Set Folder", "フォルダ設定", "폴더 설정", "Ordner wählen", "Dossier", "Carpeta", "Папка"],
  "锁屏": ["鎖定", "Lock", "ロック", "잠금", "Sperren", "Verrouiller", "Bloquear", "Блок."],
  "睡眠": ["睡眠", "Sleep", "スリープ", "절전", "Energie sparen", "Veille", "Suspender", "Сон"],
  "休眠": ["休眠", "Hibernate", "休止状態", "최대 절전", "Ruhezustand", "Veille prol.", "Hibernar", "Гибернация"],
  "关机": ["關機", "Shut Down", "シャットダウン", "시스템 종료", "Herunterfahren", "Arrêter", "Apagar", "Выкл."],
  "重启": ["重新啟動", "Restart", "再起動", "다시 시작", "Neustarten", "Redémarrer", "Reiniciar", "Перезагр."],
  "防休眠": ["防休眠", "Awake", "スリープ防止", "절전 방지", "Wach", "Éveil", "Activo", "Не спать"],
  "防休眠常亮": ["防休眠常亮", "Keep Awake", "スリープ防止", "화면 켜짐 유지", "Wach halten", "Garder éveillé", "Mantener activo", "Не засыпать"],
  "保持常亮": ["保持常亮", "Keep Awake", "常時点灯", "항상 켜짐", "Wach halten", "Garder actif", "Mantener encendido", "Не выключать"],
  "蓝牙": ["藍牙", "Bluetooth", "Bluetooth", "블루투스", "Bluetooth", "Bluetooth", "Bluetooth", "Bluetooth"],
  "亮度": ["亮度", "Brightness", "明るさ", "밝기", "Helligkeit", "Luminosité", "Brillo", "Яркость"],
  "勿扰": ["勿擾", "DND", "集中モード", "방해 금지", "Nicht stören", "Ne pas déranger", "No molestar", "Не беспок."],
  "音量": ["音量", "Volume", "音量", "볼륨", "Lautstärke", "Volume", "Volumen", "Громкость"],

  // Music
  "未在播放": ["未在播放", "Not Playing", "停止中", "재생 안 함", "Keine Wiedergabe", "Aucune lecture", "Sin reproducción", "Не воспроизводится"],
  "等待音乐播放": ["等待音樂播放", "Waiting for audio...", "再生待機中...", "음악 재생 대기 중...", "Warte auf Musik...", "En attente de musique...", "Esperando música...", "Ожидание музыки..."],
  "歌词": ["歌詞", "Lyrics", "歌詞", "가사", "Text", "Paroles", "Letras", "Текст"],
  "列表": ["列表", "History", "履歴", "목록", "Verlauf", "Historique", "Historial", "История"],
  "歌词微调": ["歌詞微調", "Lyric Sync", "歌詞同期", "가사 싱크", "Text-Sync", "Synchro paroles", "Sincr. letras", "Синхр. текста"],
  "系统媒体": ["系統媒體", "System Media", "システムメディア", "시스템 미디어", "Systemmedien", "Média système", "Multimedia", "Системное медиа"],
  "最近播放记录": ["最近播放記錄", "Recent Tracks", "最近の再生履歴", "최근 재생 기록", "Zuletzt gespielt", "Titres récents", "Recientes", "Недавние треки"],
  "播放歌曲后将在此自动记录播放列表": [
    "播放歌曲後將在此自動記錄播放清單",
    "Tracks you play will be recorded here automatically",
    "再生した楽曲がここに自動で記録されます",
    "재생한 곡이 여기에 자동으로 기록됩니다",
    "Gespielte Titel werden hier automatisch gespeichert",
    "Les titres lus seront enregistrés ici automatiquement",
    "Las canciones reproducidas aparecerán aquí automáticamente",
    "Прослушанные треки будут автоматически сохраняться здесь",
  ],
  "活动播放源（点击切换控制）": [
    "作用中播放源（點擊切換控制）",
    "Active media sources (click to switch)",
    "アクティブな再生元（クリックで切替）",
    "활성 미디어 소스 (클릭하여 전환)",
    "Aktive Medienquellen (klicken zum Wechseln)",
    "Sources actives (cliquer pour basculer)",
    "Fuentes activas (clic para cambiar)",
    "Активные источники (клик для выбора)",
  ],

  // Clipboard & FileDrop & Capture & ColorPicker
  "复制文本、图片或文件后自动记录（最多 50 条）": [
    "複製文字、圖片或檔案後自動記錄（最多 50 條）",
    "Copied text, images, or files appear here automatically (up to 50)",
    "コピーしたテキスト・画像・ファイルを自動記録（最大50件）",
    "복사한 텍스트, 이미지, 파일이 자동으로 기록됩니다 (최대 50개)",
    "Kopierte Texte, Bilder oder Dateien erscheinen hier (max. 50)",
    "Textes, images et fichiers copiés enregistrés ici (max. 50)",
    "Texto, imágenes o archivos copiados se guardan aquí (máx. 50)",
    "Скопированный текст, фото и файлы сохраняются здесь (до 50)",
  ],
  "LocalSend 兼容": ["LocalSend 相容", "LocalSend Ready", "LocalSend 互換", "LocalSend 호환", "LocalSend-bereit", "Compatible LocalSend", "Compatible LocalSend", "LocalSend"],
  "兼容 LocalSend / 手机浏览器": ["相容 LocalSend / 手機瀏覽器", "LocalSend & Mobile Browser", "LocalSend・スマホブラウザ対応", "LocalSend / 모바일 브라우저 호환", "LocalSend & Handy-Browser", "LocalSend et navigateur mobile", "LocalSend y navegador móvil", "LocalSend и браузер телефона"],
  "接收中": ["接收中", "Listening", "受信待機中", "수신 중", "Aktiv", "En écoute", "Escuchando", "Приём"],
  "点击开启接收": ["點擊開啟接收", "Click to Start", "クリックで開始", "클릭하여 시작", "Zum Starten klicken", "Démarrer", "Activar", "Включить"],
  "暂无接收记录": ["暫無接收記錄", "No files received yet", "受信履歴はありません", "수신 기록이 없습니다", "Noch keine Dateien", "Aucun fichier reçu", "Sin archivos recibidos", "Файлов пока нет"],
  "服务未启动（开启后零流量局域网互传）": [
    "服務未啟動（開啟後零流量區域網路互傳）",
    "Service stopped (enable for zero-internet LAN transfer)",
    "サービス停止中（オンにすると LAN 内高速転送）",
    "서비스 중지됨 (켜면 LAN 파일 전송 가능)",
    "Dienst gestoppt (für LAN-Übertragung aktivieren)",
    "Service arrêté (activez pour transférer en LAN)",
    "Servicio detenido (actívalo para transferir en LAN)",
    "Служба остановлена (включите для передачи по LAN)",
  ],
  "支持 LocalSend（小米/OPPO/vivo/荣耀/iOS）及手机浏览器访问上方地址直传": [
    "支援 LocalSend 及手機瀏覽器存取上方網址直傳",
    "Works with LocalSend and any mobile browser via the URL above",
    "LocalSend およびスマホブラウザから上記アドレスへ送信可能",
    "LocalSend 및 모바일 브라우저에서 위 주소로 바로 전송 가능",
    "Kompatibel mit LocalSend und jedem Smartphone-Browser über die URL oben",
    "Compatible LocalSend et tout navigateur mobile via l'adresse ci-dessus",
    "Compatible con LocalSend y navegador móvil mediante la URL superior",
    "Работает с LocalSend и браузером телефона по адресу выше",
  ],
  "发送": ["傳送", "Send", "送信", "전송", "Senden", "Envoyer", "Enviar", "Отправить"],
  "发文件": ["傳檔案", "Send File", "ファイル送信", "파일 보내기", "Datei senden", "Envoyer fichier", "Enviar archivo", "Файл"],
  "截图": ["截圖", "Capture", "撮影", "캡처", "Aufnahme", "Capture", "Captura", "Снимок"],
  "滚动": ["捲動", "Scroll", "スクロール", "스크롤", "Scroll", "Défil.", "Desplaz.", "Прокрутка"],
  "滚动截图": ["捲動截圖", "Scroll Capture", "スクロール撮影", "스크롤 캡처", "Scroll-Screenshot", "Capture défilante", "Captura larga", "Длинный снимок"],
  "全屏": ["全螢幕", "Fullscreen", "全画面", "전체 화면", "Vollbild", "Plein écran", "Pantalla", "Весь экран"],
  "区域": ["區域", "Region", "範囲", "영역", "Bereich", "Zone", "Zona", "Область"],
  "录屏": ["錄影", "Record", "録画", "녹화", "Aufnahme", "Enreg.", "Grabar", "Запись"],
  "固定最近截图": ["固定最近截圖", "Pin Last", "直近をピン留め", "최근 캡처 고정", "Letzten anheften", "Épingler dernier", "Fijar última", "Закрепить"],
  "固定最近截图到桌面": ["固定最近截圖到桌面", "Pin last screenshot to desktop", "直近のスクショをデスクトップに固定", "최근 스크린샷을 바탕화면에 고정", "Letzten Screenshot anheften", "Épingler la dernière capture", "Fijar última captura", "Закрепить последний снимок"],
  "屏幕取色": ["螢幕取色", "Pick Color", "色を取得", "색상 추출", "Farbe wählen", "Pipette", "Capturar color", "Взять цвет"],
  "点击开始屏幕取色": ["點擊開始螢幕取色", "Click to pick a color on screen", "クリックで画面から色を取得", "클릭하여 화면 색상 추출", "Klicken zum Farbaufnehmen", "Cliquer pour prélever une couleur", "Clic para capturar color", "Нажмите для выбора цвета"],
  "点击取色，移动放大预览": ["點擊取色，移動放大預覽", "Click to pick, move to magnify", "クリックで取得・移動で拡大", "클릭하여 추출, 이동하여 확대", "Klicken zum Wählen, Bewegen für Lupe", "Cliquer pour choisir, bouger pour zoomer", "Clic para elegir, mueve para ampliar", "Клик — выбор, движение — лупа"],
  "复制 HEX 色值": ["複製 HEX 色值", "Copy HEX color", "HEX 値をコピー", "HEX 코드 복사", "HEX kopieren", "Copier HEX", "Copiar HEX", "Копировать HEX"],

  // === New 8 Plugins ===
  // Finance
  "A股": ["A股", "Stocks", "株式", "주식", "Aktien", "Bourse", "Bolsa", "Акции"],
  "A股自选": ["A股自選", "Watchlist", "銘柄リスト", "관심 종목", "Watchlist", "Suivi", "Cartera", "Акции"],
  "汇率": ["匯率", "FX", "為替", "환율", "Kurse", "Devises", "Divisas", "Валюты"],
  "汇率换算": ["匯率換算", "Currency Converter", "為替換算", "환율 계산기", "Währungsrechner", "Convertisseur", "Conversor", "Конвертер"],
  "油价": ["油價", "Fuel", "燃料", "유가", "Sprit", "Carburant", "Gasolina", "Топливо"],
  "今日油价": ["今日油價", "Fuel Prices", "ガソリン価格", "오늘의 유가", "Kraftstoffpreise", "Prix carburant", "Combustible", "Цены на топливо"],
  "参考汇率": ["參考匯率", "Ref. Rate", "参考レート", "참고 환율", "Referenzkurs", "Taux réf.", "Tasa ref.", "Курс"],
  "参考油价": ["參考油價", "Ref. Fuel", "参考価格", "참고 유가", "Referenzpreis", "Prix réf.", "Precio ref.", "Цена"],
  "互换": ["互換", "Swap", "入替", "교환", "Tauschen", "Inverser", "Invertir", "Поменять"],
  "互换币种": ["互換幣種", "Swap currencies", "通貨を入れ替え", "통화 전환", "Währungen tauschen", "Inverser les devises", "Invertir divisas", "Поменять валюты"],
  "加入自选": ["加入自選", "Add Stock", "銘柄を追加", "종목 추가", "Hinzufügen", "Ajouter", "Añadir", "Добавить"],
  "美元": ["美元", "USD", "米ドル", "미국 달러", "USD", "USD", "USD", "USD"],
  "人民币": ["人民幣", "CNY", "人民元", "위안", "CNY", "CNY", "CNY", "CNY"],
  "欧元": ["歐元", "EUR", "ユーロ", "유로", "EUR", "EUR", "EUR", "EUR"],
  "日元": ["日圓", "JPY", "日本円", "엔", "JPY", "JPY", "JPY", "JPY"],
  "英镑": ["英鎊", "GBP", "ポンド", "파운드", "GBP", "GBP", "GBP", "GBP"],
  "港币": ["港幣", "HKD", "香港ドル", "홍콩 달러", "HKD", "HKD", "HKD", "HKD"],
  "韩元": ["韓元", "KRW", "원", "원", "KRW", "KRW", "KRW", "KRW"],
  "澳元": ["澳元", "AUD", "豪ドル", "호주 달러", "AUD", "AUD", "AUD", "AUD"],
  "加元": ["加元", "CAD", "カナダドル", "캐나다 달러", "CAD", "CAD", "CAD", "CAD"],

  // Countdown & Express
  "新建倒数日": ["新增倒數日", "New Countdown", "カウントダウン追加", "새 디데이", "Neuer Countdown", "Nouveau compte à rebours", "Nueva cuenta atrás", "Новый отсчёт"],
  "每年重复": ["每年重複", "Repeat Yearly", "毎年繰り返し", "매년 반복", "Jährlich", "Annuel", "Anual", "Ежегодно"],
  "已到达": ["已到達", "Reached", "当日", "도달함", "Erreicht", "Atteint", "Alcanzado", "Наступило"],
  "添加包裹": ["新增包裹", "Add Package", "荷物を追加", "택배 추가", "Paket hinzufügen", "Ajouter un colis", "Añadir envío", "Добавить посылку"],
  "查询中": ["查詢中", "Checking", "照会中", "조회 중", "Prüfe", "Vérification", "Consultando", "Проверка"],
  "查询中...": ["查詢中...", "Checking...", "照会中...", "조회 중...", "Prüfe...", "Vérification...", "Consultando...", "Проверка..."],
  "查询失败": ["查詢失敗", "Lookup failed", "照会失敗", "조회 실패", "Fehler", "Échec", "Error", "Ошибка"],
  "点击查询": ["點擊查詢", "Click to check", "クリックで照会", "클릭하여 조회", "Zum Prüfen klicken", "Cliquer pour vérifier", "Clic para consultar", "Нажмите для проверки"],
  "官网实时查询": ["官網即時查詢", "Track on Carrier Site", "公式サイトで追跡", "공식 사이트 조회", "Auf Website verfolgen", "Suivre sur le site", "Ver en web oficial", "На сайте службы"],
  "打开官网核验": ["開啟官網核驗", "Open Carrier Site", "公式サイトを開く", "공식 사이트 열기", "Website öffnen", "Ouvrir le site", "Abrir web oficial", "Открыть сайт"],
  "打开官网实时核验": ["開啟官網即時核驗", "Track live on carrier site", "公式サイトでリアルタイム確認", "공식 사이트에서 실시간 조회", "Live auf Website prüfen", "Suivre en direct", "Ver seguimiento real", "Проверить на сайте"],
  "复制单号": ["複製單號", "Copy Number", "番号コピー", "운송장 복사", "Nummer kopieren", "Copier n°", "Copiar n.º", "Копировать трек"],
  "已签收": ["已簽收", "Delivered", "配達完了", "배송 완료", "Zugestellt", "Livré", "Entregado", "Доставлено"],
  "派送中": ["派送中", "Out for Delivery", "配達中", "배송 중", "In Zustellung", "En livraison", "En reparto", "У курьера"],
  "运输中": ["運送中", "In Transit", "輸送中", "이동 중", "Unterwegs", "En transit", "En tránsito", "В пути"],
  "待揽收": ["待攬收", "Pending Pickup", "集荷待ち", "집하 대기", "Abholung ausstehend", "En attente", "Pendiente", "Ожидает"],

  // DailyFeed & DailyQuote & GalleryFeed & Horoscope
  "微博": ["微博", "Weibo", "Weibo", "웨이보", "Weibo", "Weibo", "Weibo", "Weibo"],
  "知乎": ["知乎", "Zhihu", "Zhihu", "즈후", "Zhihu", "Zhihu", "Zhihu", "Zhihu"],
  "B站": ["B站", "Bilibili", "Bilibili", "빌리빌리", "Bilibili", "Bilibili", "Bilibili", "Bilibili"],
  "IT之家": ["IT之家", "ITHome", "ITHome", "ITHome", "ITHome", "ITHome", "ITHome", "ITHome"],
  "百度热搜": ["百度熱搜", "Baidu Trends", "百度急上昇", "바이두 인기", "Baidu-Trends", "Tendances Baidu", "Tendencias Baidu", "Тренды Baidu"],
  "48小时榜": ["48小時榜", "48h", "48時間", "48시간", "48 Std.", "48 h", "48 h", "48 ч"],
  "周热榜": ["週熱榜", "Weekly", "週間", "주간", "Woche", "Semaine", "Semanal", "Неделя"],
  "月热榜": ["月熱榜", "Monthly", "月間", "월간", "Monat", "Mois", "Mensual", "Месяц"],
  "周评论榜": ["週評論榜", "Comments · 7d", "週間コメント", "주간 댓글", "Kommentare · 7T", "Avis · 7 j", "Comentarios · 7 d", "Обсуждения · 7 дн."],
  "榜单加载失败，点击重试": ["榜單載入失敗，點擊重試", "Could not load. Click to retry.", "読み込み失敗。クリックで再試行", "로드 실패. 클릭하여 다시 시도", "Laden fehlgeschlagen. Erneut versuchen", "Échec du chargement. Réessayer", "Error al cargar. Reintentar", "Не удалось загрузить. Повторить"],
  "历史": ["歷史", "History", "歴史", "역사", "Historie", "Histoire", "Historia", "История"],
  "古诗词": ["古詩詞", "Poetry", "漢詩", "고시", "Gedicht", "Poésie", "Poesía", "Стихи"],
  "诗词": ["詩詞", "Poem", "詩", "시", "Gedicht", "Poème", "Poema", "Стих"],
  "一言": ["一言", "Quote", "一言", "명언", "Zitat", "Citation", "Cita", "Цитата"],
  "成语": ["成語", "Idiom", "熟語", "사자성어", "Idiom", "Idiotisme", "Modismo", "Идиома"],
  "成语词典": ["成語詞典", "Idiom Dictionary", "熟語辞典", "사자성어 사전", "Redewendungen", "Expressions", "Modismos", "Идиомы"],
  "换一条": ["換一條", "Next", "次へ", "다음", "Nächstes", "Suivant", "Siguiente", "След."],
  "换一张": ["換一張", "Next", "次の画像", "다음 사진", "Nächstes", "Suivante", "Siguiente", "След."],
  "点击换一张": ["點擊換一張", "Click for next image", "クリックで次の画像", "클릭하여 다음 사진", "Klicken für nächstes Bild", "Cliquer pour l'image suivante", "Clic para siguiente", "Следующее фото"],
  "必应壁纸": ["必應桌布", "Bing Daily", "Bing 壁紙", "Bing 배경", "Bing-Bild", "Bing", "Bing", "Bing"],
  "风光": ["風光", "Nature", "風景", "풍경", "Natur", "Nature", "Paisaje", "Природа"],
  "萌宠": ["萌寵", "Pets", "ペット", "반려동물", "Tiere", "Animaux", "Mascotas", "Питомцы"],
  "插画集": ["插畫集", "Art", "イラスト", "일러스트", "Kunst", "Art", "Arte", "Арт"],
  "综合": ["綜合", "Overall", "総合", "종합", "Gesamt", "Global", "General", "Общий"],
  "爱情": ["愛情", "Love", "恋愛", "애정", "Liebe", "Amour", "Amor", "Любовь"],
  "事业": ["事業", "Career", "仕事", "직장", "Karriere", "Travail", "Trabajo", "Карьера"],
  "财运": ["財運", "Wealth", "金運", "재물", "Finanzen", "Finances", "Dinero", "Финансы"],
  "健康": ["健康", "Health", "健康", "건강", "Gesundheit", "Santé", "Salud", "Здоровье"],
  "白羊座": ["白羊座", "Aries", "牡羊座", "양자리", "Widder", "Bélier", "Aries", "Овен"],
  "金牛座": ["金牛座", "Taurus", "牡牛座", "황소자리", "Stier", "Taureau", "Tauro", "Телец"],
  "双子座": ["雙子座", "Gemini", "双子座", "쌍둥이자리", "Zwillinge", "Gémeaux", "Géminis", "Близнецы"],
  "巨蟹座": ["巨蟹座", "Cancer", "蟹座", "게자리", "Krebs", "Cancer", "Cáncer", "Рак"],
  "狮子座": ["獅子座", "Leo", "獅子座", "사자자리", "Löwe", "Lion", "Leo", "Лев"],
  "处女座": ["處女座", "Virgo", "乙女座", "처녀자리", "Jungfrau", "Vierge", "Virgo", "Дева"],
  "天秤座": ["天秤座", "Libra", "天秤座", "천칭자리", "Waage", "Balance", "Libra", "Весы"],
  "天蝎座": ["天蠍座", "Scorpio", "蠍座", "전갈자리", "Skorpion", "Scorpion", "Escorpio", "Скорпион"],
  "射手座": ["射手座", "Sagittarius", "射手座", "사수자리", "Schütze", "Sagittaire", "Sagitario", "Стрелец"],
  "摩羯座": ["摩羯座", "Capricorn", "山羊座", "염소자리", "Steinbock", "Capricorne", "Capricornio", "Козерог"],
  "水瓶座": ["水瓶座", "Aquarius", "水瓶座", "물병자리", "Wassermann", "Verseau", "Acuario", "Водолей"],
  "双鱼座": ["雙魚座", "Pisces", "魚座", "물고기자리", "Fische", "Poissons", "Piscis", "Рыбы"],

  // QuickTools
  "强密码": ["強密碼", "Password", "パスワード", "비밀번호", "Passwort", "Mot de passe", "Contraseña", "Пароль"],
  "二维码": ["二維碼", "QR Code", "QRコード", "QR 코드", "QR-Code", "Code QR", "Código QR", "QR-код"],
  "文本翻译": ["文字翻譯", "Text & Translate", "変換・翻訳", "텍스트/번역", "Text & Übersetzer", "Texte & Trad.", "Texto y Trad.", "Текст/Перевод"],
  "IP·短链": ["IP·短鏈", "IP & Short URL", "IP・短縮URL", "IP·단축URL", "IP & Kurz-URL", "IP & URL", "IP y URL", "IP и ссылки"],
  "公网 IP 与短链": ["公網 IP 與短鏈", "Public IP & Short URL", "グローバル IP・短縮 URL", "공인 IP 및 단축 URL", "Öffentliche IP & Kurz-URL", "IP publique et URL courte", "IP pública y URL corta", "Внешний IP и ссылки"],
  "大写 A-Z": ["大寫 A-Z", "A-Z", "大文字 A-Z", "대문자 A-Z", "A-Z", "A-Z", "A-Z", "A-Z"],
  "小写 a-z": ["小寫 a-z", "a-z", "小文字 a-z", "소문자 a-z", "a-z", "a-z", "a-z", "a-z"],
  "数字 0-9": ["數字 0-9", "0-9", "数字 0-9", "숫자 0-9", "0-9", "0-9", "0-9", "0-9"],
  "符号 !@#": ["符號 !@#", "Symbols !@#", "記号 !@#", "기호 !@#", "Symbole !@#", "Symboles !@#", "Símbolos !@#", "Символы !@#"],
  "复制密码": ["複製密碼", "Copy Password", "パスワードコピー", "비밀번호 복사", "Passwort kopieren", "Copier", "Copiar", "Копировать"],
  "复制内容": ["複製內容", "Copy Text", "内容をコピー", "내용 복사", "Text kopieren", "Copier le texte", "Copiar texto", "Копировать"],
  "复制文本": ["複製文字", "Copy Text", "テキストコピー", "텍스트 복사", "Text kopieren", "Copier le texte", "Copiar texto", "Копировать"],
  "翻译": ["翻譯", "Translate", "翻訳", "번역", "Übersetzen", "Traduire", "Traducir", "Перевести"],
  "翻译中...": ["翻譯中...", "Translating...", "翻訳中...", "번역 중...", "Übersetze...", "Traduction...", "Traduciendo...", "Перевод..."],
  "简→繁": ["簡→繁", "Simp→Trad", "簡→繁", "간→번", "Vereinf.→Trad.", "Simp.→Trad.", "Simp→Trad", "Упр→Трад"],
  "繁→简": ["繁→簡", "Trad→Simp", "繁→簡", "번→간", "Trad.→Vereinf.", "Trad.→Simp.", "Trad→Simp", "Трад→Упр"],
  "URL 编码": ["URL 編碼", "URL Encode", "URL エンコード", "URL 인코딩", "URL-Encode", "Encoder URL", "Codificar URL", "URL-код"],
  "URL 解码": ["URL 解碼", "URL Decode", "URL デコード", "URL 디코딩", "URL-Decode", "Décoder URL", "Decodificar URL", "URL-декод"],
  "B64 编码": ["B64 編碼", "B64 Encode", "B64 エンコード", "B64 인코딩", "B64-Encode", "Encoder B64", "Codificar B64", "B64-код"],
  "B64 解码": ["B64 解碼", "B64 Decode", "B64 デコード", "B64 디코딩", "B64-Decode", "Décoder B64", "Decodificar B64", "B64-декод"],
  "查 IP": ["查 IP", "Check IP", "IP 照会", "IP 조회", "IP prüfen", "Vérifier IP", "Ver IP", "Узнать IP"],
  "公网 IPv4": ["公網 IPv4", "Public IPv4", "グローバル IPv4", "공인 IPv4", "Öffentliche IPv4", "IPv4 publique", "IPv4 pública", "Внешний IPv4"],
  "短链接生成（is.gd）": ["短連結產生（is.gd）", "Short URL (is.gd)", "短縮 URL 生成（is.gd）", "단축 URL 생성 (is.gd)", "Kurz-URL (is.gd)", "URL courte (is.gd)", "URL corta (is.gd)", "Короткая ссылка (is.gd)"],
  "https://... 生成短链": ["https://... 產生短鏈", "https://... shorten URL", "https://... 短縮 URL を生成", "https://... 단축 URL 생성", "https://... URL kürzen", "https://... raccourcir", "https://... acortar URL", "https://... сократить"],
  "极强": ["極強", "Very Strong", "最強", "매우 강함", "Sehr stark", "Très fort", "Muy fuerte", "Очень надёжный"],
  "较强": ["較強", "Strong", "強い", "강함", "Stark", "Fort", "Fuerte", "Надёжный"],
  "中等": ["中等", "Medium", "普通", "보통", "Mittel", "Moyen", "Media", "Средний"],
  "较弱": ["較弱", "Weak", "弱い", "약함", "Schwach", "Faible", "Débil", "Слабый"],
  "文本超过 134 字节上限": ["文字超過 134 位元組上限", "Text exceeds 134-byte limit", "134バイトの上限を超えています", "134바이트 제한을 초과했습니다", "Text überschreitet 134-Byte-Limit", "Dépasse la limite de 134 octets", "Supera el límite de 134 bytes", "Превышен лимит 134 байт"],

  // Plugin Names as standalone labels (for headers/badges/categories)
  "时钟": ["時鐘", "Clock", "時計", "시계", "Uhr", "Horloge", "Reloj", "Часы"],
  "天气": ["天氣", "Weather", "天気", "날씨", "Wetter", "Météo", "Clima", "Погода"],
  "系统占用": ["系統佔用", "System Monitor", "システムモニター", "시스템 모니터", "Systemmonitor", "Moniteur système", "Monitor del sistema", "Системный монитор"],
  "日历": ["行事曆", "Calendar", "カレンダー", "캘린더", "Kalender", "Calendrier", "Calendario", "Календарь"],
  "电量": ["電量", "Battery", "バッテリー", "배터리", "Akku", "Batterie", "Batería", "Батарея"],
  "专注计时": ["專注計時", "Focus Timer", "集中タイマー", "집중 타이머", "Fokus-Timer", "Minuteur Focus", "Temporizador", "Таймер фокуса"],
  "备忘录": ["備忘錄", "Notes", "メモ", "메모", "Notizen", "Notes", "Notas", "Заметки"],
  "快捷启动": ["快速啟動", "Quick Links", "クイック起動", "빠른 실행", "Schnellstart", "Lancement rapide", "Accesos directos", "Быстрый запуск"],
  "快捷方式": ["捷徑", "Quick Links", "クイックリンク", "바로가기", "Schnellzugriff", "Raccourcis", "Accesos directos", "Быстрые ссылки"],
  "回忆": ["回憶", "Photos", "フォト", "추억 사진", "Fotos", "Photos", "Fotos", "Фотографии"],
  "快捷开关": ["快速開關", "Quick Toggles", "クイック設定", "빠른 토글", "Schnellschalter", "Actions rapides", "Ajustes rápidos", "Быстрые действия"],
  "提醒事项": ["提醒事項", "Reminders", "リマインダー", "미리 알림", "Erinnerungen", "Rappels", "Recordatorios", "Напоминания"],
  "正在播放": ["正在播放", "Now Playing", "再生中", "지금 재생 중", "Aktuelle Wiedergabe", "Lecture en cours", "En reproducción", "Сейчас играет"],
  "剪切板": ["剪貼簿", "Clipboard", "クリップボード", "클립보드", "Zwischenablage", "Presse-papiers", "Portapapeles", "Буфер обмена"],
  "局域网快传": ["區域網路快傳", "LAN File Drop", "LAN ファイル転送", "LAN 파일 전송", "LAN-Dateiübertragung", "Transfert LAN", "Envío LAN", "Передача по LAN"],
  "截图工具": ["截圖工具", "Screenshot", "スクリーンショット", "스크린샷", "Screenshot", "Capture d'écran", "Captura", "Снимок экрана"],
  "计算器": ["計算機", "Calculator", "電卓", "계산기", "Rechner", "Calculatrice", "Calculadora", "Калькулятор"],
  "取色器": ["取色器", "Color Picker", "カラーピッカー", "색상 선택기", "Farbwähler", "Pipette", "Selector de color", "Пипетка"],
  "财经速览": ["財經速覽", "Finance", "金融マーケット", "금융 시세", "Finanzen", "Finance", "Finanzas", "Финансы"],
  "倒数日": ["倒數日", "Countdown", "カウントダウン", "디데이", "Countdown", "Compte à rebours", "Cuenta atrás", "Обратный отсчёт"],
  "快递追踪": ["快遞追蹤", "Package Tracker", "荷物追跡", "택배 조회", "Paketverfolgung", "Suivi de colis", "Rastreo de envíos", "Отслеживание посылок"],
  "今日热榜": ["今日熱榜", "Trending Now", "トレンドニュース", "실시간 트렌드", "Trends", "Tendances", "Tendencias", "Тренды дня"],
  "每日一读": ["每日一讀", "Daily Quote", "今日の一言", "오늘의 한 줄", "Zitat des Tages", "Citation du jour", "Cita del día", "Цитата дня"],
  "极客工具": ["極客工具", "Quick Tools", "クイックツール", "퀵 툴즈", "Schnell-Tools", "Outils rapides", "Herramientas rápidas", "Инструменты"],
  "随机画报": ["隨機畫報", "Daily Gallery", "ランダム画報", "랜덤 갤러리", "Zufallsgalerie", "Galerie du jour", "Galería diaria", "Галерея дня"],
  "星座运势": ["星座運勢", "Horoscope", "星座占い", "별자리 운세", "Horoskop", "Horoscope", "Horóscopo", "Гороскоп"],

  // === Audited HTML & WebUI JS Strings ===
  "设置 ·": ["設定 ·", "Settings ·", "設定 ·", "설정 ·", "Einstellungen ·", "Paramètres ·", "Ajustes ·", "Настройки ·"],
  "设置分类": ["設定分類", "Settings Categories", "設定カテゴリ", "설정 분류", "Kategorien", "Catégories", "Categorías", "Категории"],
  "粘贴离线激活码（例如 M1-PRO-...）": ["貼上離線啟用碼（例如 M1-PRO-...）", "Paste offline license key (e.g. M1-PRO-...)", "オフライン認証コードを貼り付け (M1-PRO-...)", "오프라인 활성화 코드 붙여넣기 (M1-PRO-...)", "Offline-Lizenzschlüssel einfügen (M1-PRO-...)", "Coller la clé de licence (M1-PRO-...)", "Pega el código de licencia (M1-PRO-...)", "Вставьте ключ лицензии (M1-PRO-...)"],
  "横幅提醒与 Windows 系统通知收录": ["橫幅提醒與 Windows 系統通知收錄","Banners and Windows notifications","バナーと Windows 通知","배너 및 Windows 알림","Banner und Windows-Benachrichtigungen","Bannières et notifications Windows","Avisos y notificaciones de Windows","Баннеры и уведомления Windows"],
  "一次激活永久有效并绑定本机，感谢支持独立开发": ["一次啟用永久有效並綁定本機，感謝支持獨立開發", "Activate once for lifetime use on this PC. Thanks for supporting indie dev!", "一度の認証で本機にて永久有効。個人開発へのご支援に感謝します！", "한 번의 인증으로 이 PC에서 영구 사용 가능합니다. 후원 감사합니다!", "Einmal aktivieren, lebenslang auf diesem PC nutzen. Danke für die Unterstützung!", "Activation à vie liée à ce PC. Merci de soutenir le développement indépendant !", "Activa una vez para siempre en este PC. ¡Gracias por apoyar el desarrollo!", "Пожизненная активация для этого ПК. Спасибо за поддержку!"],
  "同尺寸组件堆叠切换": ["同尺寸元件堆疊切換", "Same-Size Widget Stacking", "同サイズウィジェットのスタック切替", "같은 크기 위젯 스택 전환", "Stapeln gleich großer Widgets", "Empilement de widgets de même taille", "Apilado de widgets del mismo tamaño", "Стопки виджетов одного размера"],
  "长停留通知与多组展开": ["長停留通知與多組展開", "Extended Duration & Multi-Group Expand", "長時間表示と複数グループ展開", "장시간 알림 및 다중 그룹 펼치기", "Lange Anzeigedauer & Mehrfach-Gruppen", "Durée étendue et ouverture multiple", "Duración extendida y grupos múltiples", "Длительные уведомления и несколько групп"],
  "赞赏支持": ["贊賞支持", "Sponsor", "開発を支援", "후원하기", "Unterstützen", "Soutenir", "Apoyar", "Поддержать"],
  "扫码后联系作者发码": ["掃碼後聯繫作者發碼", "Scan & contact author for license key", "スキャン後、作者へご連絡ください", "스캔 후 개발자에게 코드 요청", "Scannen & Autor für Schlüssel kontaktieren", "Scannez puis contactez l'auteur", "Escanea y contacta al autor", "Отсканируйте и свяжитесь с автором"],
  "用户交流群": ["使用者交流群", "User Community", "ユーザーコミュニティ", "사용자 커뮤니티", "Community", "Communauté", "Comunidad", "Сообщество"],
  "联系作者": ["聯繫作者", "Contact Author", "作者に連絡", "개발자 연락처", "Autor kontaktieren", "Contacter l'auteur", "Contactar autor", "Связаться с автором"],
  "作者微信": ["作者微信", "Author WeChat", "作者 WeChat", "개발자 위챗", "Autor WeChat", "WeChat de l'auteur", "WeChat del autor", "WeChat автора"],
  "系统与更新": ["系統與更新", "System & Updates", "システムと更新", "시스템 및 업데이트", "System & Updates", "Système et MàJ", "Sistema y MàJ", "Система и обновления"],
  "提交反馈": ["提交回饋", "Send Feedback", "フィードバック", "피드백 보내기", "Feedback", "Commentaires", "Comentarios", "Отзыв"],
  "底部操作按钮自动隐藏为 Pro 专业版功能": ["底部操作按鈕自動隱藏為 Pro 專業版功能", "Auto-hide bottom bar requires Pro", "下部バーの自動非表示は Pro 版機能です", "하단 바 자동 숨김은 Pro 기능입니다", "Automatisches Ausblenden der Leiste erfordert Pro", "Le masquage auto de la barre nécessite Pro", "Ocultar la barra inferior requiere Pro", "Автоскрытие нижней панели доступно в Pro"],
  "4 列及以上多列扩展为 Pro 专业版功能": ["4 欄及以上多欄擴展為 Pro 專業版功能", "4+ grid columns requires Pro", "4列以上の拡張は Pro 版機能です", "4열 이상 확장은 Pro 기능입니다", "4+ Spalten erfordert Pro", "4+ colonnes nécessite Pro", "4+ columnas requiere Pro", "4+ колонок доступно в Pro"],
  "同尺寸小组件叠放切换为 Pro 专业版功能": ["同尺寸小元件疊放切換為 Pro 專業版功能", "Widget stacking requires Pro", "ウィジェットの重ね置きは Pro 版機能です", "위젯 스택은 Pro 기능입니다", "Widget-Stapel erfordert Pro", "L'empilement de widgets nécessite Pro", "Apilar widgets requiere Pro", "Стопки виджетов доступны в Pro"],
  "1~5 秒自定义资源刷新时长为 Pro 专业版功能": ["1~5 秒自訂資源重新整理時長為 Pro 專業版功能", "Custom 1–5s telemetry refresh requires Pro", "1〜5秒の監視更新間隔は Pro 版機能です", "1~5초 모니터링 주기는 Pro 기능입니다", "1–5s Abtastrate erfordert Pro", "L'intervalle 1–5 s nécessite Pro", "El muestreo de 1–5 s requiere Pro", "Интервал 1–5 с доступен в Pro"],
  "0~5 秒自定义移出收起延迟为 Pro 专业版功能": ["0~5 秒自訂移出收合延遲為 Pro 專業版功能", "Custom 0–5s auto-hide delay requires Pro", "0〜5秒の自動格納遅延は Pro 版機能です", "0~5초 숨김 지연은 Pro 기능입니다", "0–5s Ausblend-Delay erfordert Pro", "Le délai 0–5 s nécessite Pro", "El retraso de 0–5 s requiere Pro", "Задержка 0–5 с доступна в Pro"],
  "5 秒以上长停留与常驻手动关闭为 Pro 专业版功能": ["5 秒以上長停留與常駐手動關閉為 Pro 專業版功能", "Duration > 5s & sticky notifications require Pro", "5秒超の表示と常駐は Pro 版機能です", "5초 초과 표시 및 수동 닫기는 Pro 기능입니다", "Dauer > 5s & manuelles Schließen erfordert Pro", "Durée > 5 s et persistance nécessitent Pro", "Duración > 5 s y cierre manual requieren Pro", "Длительность > 5 с доступна в Pro"],
  "自定义 2~5 组通知分组上限为 Pro 专业版功能": ["自訂 2~5 組通知分組上限為 Pro 專業版功能", "Custom 2–5 notification groups requires Pro", "2〜5グループ設定は Pro 版機能です", "2~5 알림 그룹 설정은 Pro 기능입니다", "2–5 Gruppen erfordert Pro", "2–5 groupes nécessite Pro", "2–5 grupos requiere Pro", "2–5 групп доступно в Pro"],
  "自定义通知分组展开方式为 Pro 专业版功能": ["自訂通知分組展開方式為 Pro 專業版功能", "Multi-group expand requires Pro", "複数グループ展開は Pro 版機能です", "다중 그룹 펼치기는 Pro 기능입니다", "Mehrfach-Erweiterung erfordert Pro", "L'ouverture multiple nécessite Pro", "Expandir varios grupos requiere Pro", "Раскрытие нескольких групп доступно в Pro"],
  "请通过赞赏，联系作者获取激活码": ["請透過贊賞，聯繫作者取得啟用碼", "Sponsor and contact author to get an activation code", "支援のうえ作者から認証コードを取得してください", "후원 후 개발자에게 활성화 코드를 요청하세요", "Spenden & Autor für Aktivierungscode kontaktieren", "Contactez l'auteur pour obtenir un code d'activation", "Contacta al autor para obtener tu código", "Свяжитесь с автором для получения ключа"],
  "矩形框 (R)": ["矩形框 (R)", "Rectangle (R)", "四角形 (R)", "사각형 (R)", "Rechteck (R)", "Rectangle (R)", "Rectángulo (R)", "Прямоугольник (R)"],
  "椭圆框": ["橢圓框", "Ellipse", "楕円", "타원", "Ellipse", "Ellipse", "Elipse", "Эллипс"],
  "椭圆": ["橢圓", "Ellipse", "楕円", "타원", "Ellipse", "Ellipse", "Elipse", "Эллипс"],
  "自由画笔": ["自由畫筆", "Freehand Pen", "フリーハンド", "자유 펜", "Freihandstift", "Stylo libre", "Lápiz libre", "Карандаш"],
  "文字标注": ["文字標註", "Text Annotation", "テキスト注釈", "텍스트 주석", "Textanmerkung", "Texte", "Texto", "Текст"],
  "马赛克遮挡": ["馬賽克遮擋", "Mosaic Blur", "モザイク", "모자이크", "Mosaik", "Mosaïque", "Mosaico", "Мозаика"],
  "橡皮擦": ["橡皮擦", "Eraser", "消しゴム", "지우개", "Radierer", "Gomme", "Borrador", "Ластик"],
  "输入文字后点图片": ["輸入文字後點圖片", "Type text then click image", "文字入力後、画像をクリック", "텍스트 입력 후 이미지 클릭", "Text eingeben, dann Bild klicken", "Saisir le texte puis cliquer", "Escribe y haz clic en la imagen", "Введите текст и кликните"],
  "重做 (Ctrl+Y)": ["重做 (Ctrl+Y)", "Redo (Ctrl+Y)", "やり直す (Ctrl+Y)", "다시 실행 (Ctrl+Y)", "Wiederholen (Ctrl+Y)", "Rétablir (Ctrl+Y)", "Rehacer (Ctrl+Y)", "Повторить (Ctrl+Y)"],
  "重做": ["重做", "Redo", "やり直す", "다시 실행", "Wiederholen", "Rétablir", "Rehacer", "Повторить"],
  "置顶": ["置頂", "Pin Top", "最前面", "항상 위", "Oben", "Épingler", "Fijar", "Поверх"],
  "截图标注画布": ["截圖標註畫布", "Screenshot Canvas", "編集キャンバス", "편집 캔버스", "Zeichenfläche", "Canevas", "Lienzo", "Холст"],
  "置顶显示在其它窗口之上": ["置頂顯示在其它視窗之上", "Keep above other windows", "他ウィンドウの最前面に表示", "다른 창 위에 항상 표시", "Über anderen Fenstern halten", "Garder au premier plan", "Mantener sobre otras ventanas", "Поверх других окон"],
  "取消置顶，让贴图留在桌面上": ["取消置頂，讓貼圖留在桌面上", "Unpin so image stays on desktop", "最前面表示を解除", "고정 해제", "Nicht mehr im Vordergrund halten", "Détacher du premier plan", "Dejar de fijar arriba", "Открепить поверх окон"],
  "取消窗口置顶": ["取消視窗置頂", "Unpin Window", "最前面を解除", "창 고정 해제", "Fenster lösen", "Détacher la fenêtre", "Desfijar ventana", "Открепить окно"],
  "无法打开截图": ["無法開啟截圖", "Failed to open screenshot", "画像を開けません", "스크린샷을 열 수 없습니다", "Screenshot konnte nicht geöffnet werden", "Impossible d'ouvrir la capture", "No se pudo abrir la captura", "Не удалось открыть снимок"],
  "正在检查新版本…": ["正在檢查新版本…", "Checking for updates...", "更新を確認中...", "업데이트 확인 중...", "Suche nach Updates...", "Recherche de mises à jour...", "Buscando actualizaciones...", "Проверка обновлений..."],
  "正在检查更新（Gitee 优先）...": ["正在檢查更新（Gitee 優先）...", "Checking for updates...", "更新を確認中...", "업데이트 확인 중...", "Suche nach Updates...", "Recherche de mises à jour...", "Buscando actualizaciones...", "Проверка обновлений..."],
  "正在启动安装程序…": ["正在啟動安裝程式…", "Launching installer...", "インストーラーを起動中...", "설치 프로그램 실행 중...", "Starte Installer...", "Lancement de l'installateur...", "Iniciando instalador...", "Запуск установщика..."],
  "立即更新": ["立即更新", "Update Now", "今すぐ更新", "지금 업데이트", "Jetzt updaten", "Mettre à jour", "Actualizar", "Обновить"],
  "重试": ["重試", "Retry", "再試行", "다시 시도", "Erneut", "Réessayer", "Reintentar", "Повторить"],
  "新版本": ["新版本", "New Version", "新バージョン", "새 버전", "Neue Version", "Nouvelle version", "Nueva versión", "Новая версия"],
  "永久有效": ["永久有效", "Lifetime", "永久有効", "영구 유효", "Lebenslang", "À vie", "Vitalicia", "Пожизненно"],
  "手动关闭": ["手動關閉", "Manual", "手動終了", "수동 닫기", "Manuell", "Manuel", "Manual", "Вручную"],
  "免费版": ["免費版", "Free", "無料版", "무료 버전", "Kostenlos", "Gratuit", "Gratis", "Бесплатно"],
  "尚未激活 Pro 专业版": ["尚未啟用 Pro 專業版", "Pro license not activated", "Pro 版は未認証です", "Pro 버전이 활성화되지 않음", "Pro nicht aktiviert", "Licence Pro non activée", "Pro no activado", "Pro не активирован"],
  "已激活，感谢支持。可扫码赞赏、加入群聊或直接联系作者。": ["已啟用，感謝支持。可掃碼贊賞、加入群聊或直接聯繫作者。", "Activated — thank you for your support!", "認証済みです。ご支援ありがとうございます！", "활성화되었습니다. 후원해 주셔서 감사합니다!", "Aktiviert – vielen Dank für Ihre Unterstützung!", "Activé — merci pour votre soutien !", "Activado — ¡gracias por tu apoyo!", "Активировано — спасибо за поддержку!"],
  "自动隐藏需开通 Pro 专业版": ["自動隱藏需開通 Pro 專業版", "Auto-hide requires Pro", "自動非表示は Pro 版が必要です", "자동 숨김은 Pro가 필요합니다", "Ausblenden erfordert Pro", "Auto-masquer nécessite Pro", "Auto-ocultar requiere Pro", "Автоскрытие требует Pro"],
  "自定义延迟需开通 Pro 专业版": ["自訂延遲需開通 Pro 專業版", "Custom delay requires Pro", "遅延設定は Pro 版が必要です", "지연 설정은 Pro가 필요합니다", "Verzögerung erfordert Pro", "Délai perso. nécessite Pro", "Retraso requiere Pro", "Задержка требует Pro"],
  "组件堆叠需开通 Pro 专业版": ["元件堆疊需開通 Pro 專業版", "Widget stacking requires Pro", "スタックは Pro 版が必要です", "위젯 스택은 Pro가 필요합니다", "Stapeln erfordert Pro", "Empilement nécessite Pro", "Apilar requiere Pro", "Стопки требуют Pro"],
  "1 ~ 5 秒刷新需开通 Pro 专业版": ["1 ~ 5 秒重新整理需開通 Pro 專業版", "1–5s refresh requires Pro", "1〜5秒更新は Pro 版が必要です", "1~5초 주기는 Pro가 필요합니다", "1–5s Intervall erfordert Pro", "Intervalle 1–5 s nécessite Pro", "Muestreo 1–5 s requiere Pro", "Интервал 1–5 с требует Pro"],
  "1~5秒刷新需开通 Pro 专业版": ["1~5秒重新整理需開通 Pro 專業版", "1–5s refresh requires Pro", "1〜5秒更新は Pro 版が必要です", "1~5초 주기는 Pro가 필요합니다", "1–5s Intervall erfordert Pro", "Intervalle 1–5 s nécessite Pro", "Muestreo 1–5 s requiere Pro", "Интервал 1–5 с требует Pro"],
  "5 秒以上悬停时长需开通 Pro 专业版": ["5 秒以上懸停時長需開通 Pro 專業版", "Duration > 5s requires Pro", "5秒超の表示は Pro 版が必要です", "5초 초과 표시는 Pro가 필요합니다", "Dauer > 5s erfordert Pro", "Durée > 5 s nécessite Pro", "Duración > 5 s requiere Pro", "Длительность > 5 с требует Pro"],
  "自定义通知分组数量需开通 Pro 专业版": ["自訂通知分組數量需開通 Pro 專業版", "Custom group count requires Pro", "グループ数設定は Pro 版が必要です", "그룹 수 설정은 Pro가 필요합니다", "Gruppenanzahl erfordert Pro", "Nombre de groupes nécessite Pro", "Cantidad de grupos requiere Pro", "Число групп требует Pro"],
  "各自展开需开通 Pro 专业版": ["各自展開需開通 Pro 專業版", "Multi-expand requires Pro", "複数展開は Pro 版が必要です", "각각 펼치기는 Pro가 필요합니다", "Mehrfach-Öffnen erfordert Pro", "Ouverture multiple nécessite Pro", "Expandir varios requiere Pro", "Несколько групп требует Pro"],
  "星期日": ["星期日", "Sunday", "日曜日", "일요일", "Sonntag", "Dimanche", "Domingo", "Воскресенье"],
  "星期一": ["星期一", "Monday", "月曜日", "월요일", "Montag", "Lundi", "Lunes", "Понедельник"],
  "星期二": ["星期二", "Tuesday", "火曜日", "화요일", "Dienstag", "Mardi", "Martes", "Вторник"],
  "星期三": ["星期三", "Wednesday", "水曜日", "수요일", "Mittwoch", "Mercredi", "Miércoles", "Среда"],
  "星期四": ["星期四", "Thursday", "木曜日", "목요일", "Donnerstag", "Jeudi", "Jueves", "Четверг"],
  "星期五": ["星期五", "Friday", "金曜日", "금요일", "Freitag", "Vendredi", "Viernes", "Пятница"],
  "星期六": ["星期六", "Saturday", "土曜日", "토요일", "Samstag", "Samedi", "Sábado", "Суббота"],
  "周日": ["週日", "Sun", "日", "일", "So", "Dim", "Dom", "Вс"],
  "周一": ["週一", "Mon", "月", "월", "Mo", "Lun", "Lun", "Пн"],
  "周二": ["週二", "Tue", "火", "화", "Di", "Mar", "Mar", "Вт"],
  "周三": ["週三", "Wed", "水", "수", "Mi", "Mer", "Mié", "Ср"],
  "周四": ["週四", "Thu", "木", "목", "Do", "Jeu", "Jue", "Чт"],
  "周五": ["週五", "Fri", "金", "금", "Fr", "Ven", "Vie", "Пт"],
  "周六": ["週六", "Sat", "土", "토", "Sa", "Sam", "Sáb", "Сб"],
  "提醒": ["提醒", "Reminder", "リマインダー", "알림", "Erinnerung", "Rappel", "Recordatorio", "Напоминание"],
  "时间到了": ["時間到了", "Time is up", "時間になりました", "시간이 되었습니다", "Die Zeit ist um", "Le temps est écoulé", "Se acabó el tiempo", "Время вышло"],
  "移除组件": ["移除元件", "Remove Widget", "ウィジェットを削除", "위젯 제거", "Widget entfernen", "Supprimer le widget", "Eliminar widget", "Удалить виджет"],
  "访问作者": ["造訪作者", "Visit Author", "作者ページを開く", "개발자 방문", "Autor besuchen", "Voir l'auteur", "Visitar autor", "Страница автора"],
  "全部组件均已添加": ["全部元件均已新增", "All widgets have been added", "すべてのウィジェットが追加済みです", "모든 위젯이 추가되었습니다", "Alle Widgets wurden hinzugefügt", "Tous les widgets sont ajoutés", "Todos los widgets están añadidos", "Все виджеты уже добавлены"],
  "已复制内容": ["已複製內容", "Content copied", "コピーしました", "내용 복사됨", "Inhalt kopiert", "Contenu copié", "Contenido copiado", "Содержимое скопировано"],
  "收到文件": ["收到檔案", "File Received", "ファイルを受信", "파일 수신됨", "Datei empfangen", "Fichier reçu", "Archivo recibido", "Файл получен"],
  "您有一条新的提醒通知": ["您有一條新的提醒通知", "You have a new notification", "新しい通知が 1 件あります", "새 알림이 1건 있습니다", "Sie haben eine neue Benachrichtigung", "Vous avez une nouvelle notification", "Tienes una nueva notificación", "У вас новое уведомление"],
  "已复制运行环境与最近日志到剪贴板，正在打开 Gitee Issues…": ["已複製執行環境與最近記錄至剪貼簿，正在開啟 Gitee Issues…", "Environment info & logs copied. Opening Gitee Issues...", "環境情報とログをコピーしました。Gitee Issues を開きます...", "환경 정보와 로그를 복사했습니다. Gitee Issues를 엽니다...", "Systeminfos & Logs kopiert. Öffne Gitee Issues...", "Infos et journaux copiés. Ouverture de Gitee Issues...", "Información y registros copiados. Abriendo Gitee Issues...", "Данные и журнал скопированы. Открытие Gitee Issues..."],
  "已复制环境与运行日志，正在打开 Gitee Issues...": ["已複製環境與執行記錄，正在開啟 Gitee Issues...", "Environment info & logs copied. Opening Gitee Issues...", "環境情報とログをコピーしました。Gitee Issues を開きます...", "환경 정보와 로그를 복사했습니다. Gitee Issues를 엽니다...", "Systeminfos & Logs kopiert. Öffne Gitee Issues...", "Infos et journaux copiés. Ouverture de Gitee Issues...", "Información y registros copiados. Abriendo Gitee Issues...", "Данные и журнал скопированы. Открытие Gitee Issues..."],
  "清理内存": ["清理記憶體", "Clean RAM", "メモリ解放", "메모리 정리", "RAM bereinigen", "Libérer RAM", "Limpiar RAM", "Очистить ОЗУ"],
  "专注 25 分钟": ["專注 25 分鐘", "25 min Focus", "25分 集中", "25분 집중", "25 Min. Fokus", "Focus 25 min", "Enfoque 25 min", "Фокус 25 мин"],
  "第 1/4 轮专注达成，起身活动休息 5 分钟吧！": ["第 1/4 輪專注達成，起身活動休息 5 分鐘吧！", "Round 1/4 complete! Take a 5-minute break.", "1/4 ラウンド完了！5分間休憩しましょう。", "1/4 라운드 완료! 5분간 휴식하세요.", "Runde 1/4 geschafft! 5 Minuten Pause.", "Cycle 1/4 terminé ! Prenez 5 min de pause.", "¡Ronda 1/4 completada! Descansa 5 min.", "Раунд 1/4 завершён! Отдохните 5 минут."],
  "回顾今日核心待办事项（18:00）": ["回顧今日核心待辦事項（18:00）", "Review today's key tasks (18:00)", "今日の重要タスクを確認（18:00）", "오늘의 핵심 할 일 확인 (18:00)", "Heutige Aufgaben prüfen (18:00)", "Revoir les tâches du jour (18:00)", "Revisar tareas de hoy (18:00)", "Проверить задачи на сегодня (18:00)"],
  "设计规范_v3.pdf（来自 Office-PC）": ["設計規範_v3.pdf（來自 Office-PC）", "DesignSpec_v3.pdf (from Office-PC)", "DesignSpec_v3.pdf（Office-PC より）", "DesignSpec_v3.pdf (Office-PC)", "DesignSpec_v3.pdf (von Office-PC)", "DesignSpec_v3.pdf (de Office-PC)", "DesignSpec_v3.pdf (de Office-PC)", "DesignSpec_v3.pdf (от Office-PC)"],
  "已自动保存最新剪切板文本至历史记录": ["已自動儲存最新剪貼簿文字至歷史記錄", "Latest clipboard text saved to history", "クリップボード履歴に自動保存しました", "최신 클립보드 텍스트가 기록에 저장됨", "Zwischenablage automatisch gespeichert", "Presse-papiers enregistré dans l'historique", "Texto del portapapeles guardado", "Текст сохранён в историю буфера"],
  "休息时间结束，准备进入第 2/4 轮专注（25 分钟）": ["休息時間結束，準備進入第 2/4 輪專注（25 分鐘）", "Break over! Ready for focus round 2/4 (25 min).", "休憩終了！第2/4ラウンド（25分）を始めましょう。", "휴식 종료! 2/4 라운드 집중(25분)을 준비하세요.", "Pause vorbei! Bereit für Runde 2/4 (25 Min.).", "Pause terminée ! Prêt pour le cycle 2/4 (25 min).", "¡Descanso terminado! Listo para ronda 2/4 (25 min).", "Перерыв окончен! Готовы к раунду 2/4 (25 мин)."],

  // === Audited 25 Plugins UI Strings ===
  "台式机交流电源": ["桌上型電腦交流電源", "AC Power", "AC 電源", "AC 전원", "Netzbetrieb", "Secteur", "Corriente CA", "От сети"],
  "已充满": ["已充滿", "Full", "満充電", "완충됨", "Voll", "Plein", "Completa", "Заряжен"],
  "正在充电": ["正在充電", "Charging", "充電中", "충전 중", "Lädt", "En charge", "Cargando", "Зарядка"],
  "使用电池": ["使用電池", "On Battery", "バッテリー使用中", "배터리 사용 중", "Akkubetrieb", "Sur batterie", "Con batería", "От батареи"],
  "电源": ["電源", "Power", "電源", "전원", "Strom", "Alim.", "Energía", "Питание"],
  "蓝牙外设": ["藍牙外設", "Bluetooth", "Bluetooth 機器", "블루투스 기기", "Bluetooth", "Bluetooth", "Bluetooth", "Bluetooth"],
  "蓝牙已连接": ["藍牙已連線", "Connected", "接続済み", "연결됨", "Verbunden", "Connecté", "Conectado", "Подключено"],
  "已连接": ["已連線", "Connected", "接続済み", "연결됨", "Verbunden", "Connecté", "Conectado", "Подключено"],
  "空表达式": ["空運算式", "Empty", "空の数式", "빈 수식", "Leer", "Vide", "Vacío", "Пусто"],
  "除数不能为零": ["除數不能為零", "Cannot divide by 0", "0 で割れません", "0으로 나눌 수 없음", "Division durch 0", "Division par 0", "División por 0", "Деление на 0"],
  "括号不匹配": ["括號不匹配", "Mismatched ()", "括弧不一致", "괄호 불일치", "Klammerfehler", "Parenthèses", "Paréntesis", "Скобки"],
  "表达式不完整": ["運算式不完整", "Incomplete", "式が不完全", "수식 미완성", "Unvollständig", "Incomplet", "Incompleto", "Неполное"],
  "数字无效": ["數字無效", "Invalid number", "無効な数値", "잘못된 숫자", "Ungültige Zahl", "Nombre invalide", "Número inválido", "Неверное число"],
  "表达式无效": ["運算式無效", "Invalid expression", "無効な式", "잘못된 수식", "Ungültige Formel", "Formule invalide", "Fórmula inválida", "Неверная формула"],
  "结果超出范围": ["結果超出範圍", "Overflow", "範囲外", "범위 초과", "Überlauf", "Débordement", "Desbordamiento", "Переполнение"],
  "计算失败": ["計算失敗", "Calc error", "計算エラー", "계산 오류", "Rechenfehler", "Erreur", "Error", "Ошибка"],
  "错误": ["錯誤", "Error", "エラー", "오류", "Fehler", "Erreur", "Error", "Ошибка"],
  "东京": ["東京", "Tokyo", "東京", "도쿄", "Tokio", "Tokyo", "Tokio", "Токио"],
  "伦敦": ["倫敦", "London", "ロンドン", "런던", "London", "Londres", "Londres", "Лондон"],
  "纽约": ["紐約", "New York", "ニューヨーク", "뉴욕", "New York", "New York", "Nueva York", "Нью-Йорк"],
  "洛杉矶": ["洛杉磯", "Los Angeles", "ロサンゼルス", "로스앤젤레스", "Los Angeles", "Los Angeles", "Los Ángeles", "Лос-Анджелес"],
  "巴黎": ["巴黎", "Paris", "パリ", "파리", "Paris", "Paris", "París", "Париж"],
  "柏林": ["柏林", "Berlin", "ベルリン", "베를린", "Berlin", "Berlin", "Berlín", "Берлин"],
  "新加坡": ["新加坡", "Singapore", "シンガポール", "싱가포르", "Singapur", "Singapour", "Singapur", "Сингапур"],
  "首尔": ["首爾", "Seoul", "ソウル", "서울", "Seoul", "Séoul", "Seúl", "Сеул"],
  "迪拜": ["杜拜", "Dubai", "ドバイ", "두바이", "Dubai", "Dubaï", "Dubái", "Дубай"],
  "悉尼": ["雪梨", "Sydney", "シドニー", "시드니", "Sydney", "Sydney", "Sídney", "Сидней"],
  "芝加哥": ["芝加哥", "Chicago", "シカゴ", "시카고", "Chicago", "Chicago", "Chicago", "Чикаго"],
  "香港": ["香港", "Hong Kong", "香港", "홍콩", "Hongkong", "Hong Kong", "Hong Kong", "Гонконг"],
  "上海": ["上海", "Shanghai", "上海", "상하이", "Shanghai", "Shanghai", "Shanghái", "Шанхай"],
  "北京": ["北京", "Beijing", "北京", "베이징", "Peking", "Pékin", "Pekín", "Пекин"],
  "同时间": ["同時間", "Same time", "時差なし", "동일 시간", "Gleiche Zeit", "Même heure", "Misma hora", "То же время"],
  "已清除外部订阅，保留内置法定节假日与农历。": ["已清除外部訂閱，保留內建法定節假日與農曆。", "External calendar cleared.", "外部購読を解除しました。", "외부 구독이 삭제되었습니다.", "Externes Abo entfernt.", "Abonnement supprimé.", "Suscripción eliminada.", "Внешняя подписка удалена."],
  "正在同步 .ics 日历订阅...": ["正在同步 .ics 行事曆訂閱...", "Syncing .ics calendar...", ".ics カレンダーを同期中...", ".ics 캘린더 동기화 중...", "Synchronisiere .ics...", "Synchronisation .ics...", "Sincronizando .ics...", "Синхронизация .ics..."],
  "订阅同步成功": ["訂閱同步成功", "Calendar synced", "同期完了", "동기화 완료", "Synchronisiert", "Synchronisé", "Sincronizado", "Синхронизировано"],
  "订阅同步失败": ["訂閱同步失敗", "Sync failed", "同期失敗", "동기화 실패", "Sync fehlgeschlagen", "Échec synchro", "Error al sincronizar", "Ошибка синхр."],
  "已内置法定节假日（休/班）与农历；可额外订阅公开标准 .ics 日历。": ["已內建法定節假日（休/班）與農曆；可額外訂閱公開標準 .ics 行事曆。", "Supports public standard .ics calendar subscriptions.", "標準 .ics カレンダー購読に対応しています。", "표준 .ics 캘린더 구독을 지원합니다.", "Unterstützt öffentliche .ics-Kalenderabos.", "Prend en charge les calendriers .ics.", "Compatible con calendarios .ics.", "Поддержка подписок .ics."],
  "一键填入中国节假日公开源": ["一鍵填入中國節假日公開源", "Fill public holiday .ics URL", "祝日カレンダー URL を入力", "공휴일 URL 자동 입력", "Feiertags-URL einfügen", "Remplir URL jours fériés", "Rellenar URL festivos", "Вставить URL праздников"],
  "https://... 标准 .ics 日历订阅地址": ["https://... 標準 .ics 行事曆訂閱網址", "https://... standard .ics URL", "https://... .ics カレンダー URL", "https://... 표준 .ics 주소", "https://... .ics-Kalender-URL", "https://... URL calendrier .ics", "https://... URL calendario .ics", "https://... URL календаря .ics"],
  "贴图": ["貼圖", "Pin", "ピン", "고정", "Pin", "Épingl.", "Fijar", "Пин"],
  "框选区域并标注": ["框選區域並標註", "Select region & annotate", "範囲選択して注釈", "영역 선택 및 주석", "Bereich wählen & bearbeiten", "Zone et annotation", "Seleccionar y anotar", "Область и аннотация"],
  "截取整个桌面": ["截取整個桌面", "Capture full desktop", "デスクトップ全体を撮影", "전체 바탕화면 캡처", "Gesamten Desktop aufnehmen", "Capturer tout l'écran", "Capturar escritorio", "Весь рабочий стол"],
  "自动滚动无缝拼接": ["自動捲動無縫拼接", "Auto-scroll stitch", "自動スクロール結合", "자동 스크롤 캡처", "Auto-Scroll-Aufnahme", "Capture défilante auto", "Captura larga auto", "Автопрокрутка"],
  "录制本地 GIF 动图": ["錄製本機 GIF 動圖", "Record local GIF", "ローカル GIF 録画", "로컬 GIF 녹화", "Lokales GIF aufnehmen", "Enregistrer un GIF", "Grabar GIF local", "Записать GIF"],
  "框选区域截图": ["框選區域截圖", "Region screenshot", "範囲スクリーンショット", "영역 스크린샷", "Bereichs-Screenshot", "Capture de zone", "Captura de zona", "Снимок области"],
  "截取全屏画面": ["截取全螢幕畫面", "Fullscreen capture", "全画面キャプチャ", "전체 화면 캡처", "Vollbildaufnahme", "Capture plein écran", "Captura completa", "Снимок всего экрана"],
  "自动滚动拼接长图": ["自動捲動拼接長圖", "Scrolling capture", "スクロール長尺撮影", "스크롤 캡처", "Scroll-Screenshot", "Capture défilante", "Captura larga", "Длинный снимок"],
  "框选录制 GIF": ["框選錄製 GIF", "Record GIF region", "範囲選択 GIF 録画", "영역 GIF 녹화", "GIF-Bereich aufnehmen", "Enregistrer GIF", "Grabar GIF", "Запись GIF"],
  "操作未完成": ["操作未完成", "Cancelled", "キャンセル", "취소됨", "Abgebrochen", "Annulé", "Cancelado", "Отменено"],
  "已取消取色": ["已取消取色", "Color pick cancelled", "色取得をキャンセル", "색상 추출 취소됨", "Farbwahl abgebrochen", "Pipette annulée", "Cancelado", "Отменено"],
  "剪贴板写入失败，点色值重试": ["剪貼簿寫入失敗，點色值重試", "Clipboard failed, click to retry", "コピー失敗、クリックで再試行", "복사 실패, 클릭하여 재시도", "Kopieren fehlgeschlagen", "Échec copie, réessayer", "Error al copiar", "Ошибка копирования"],
  "移动鼠标取色…": ["移動滑鼠取色…", "Move cursor to pick...", "カーソル移動で色取得...", "마우스를 이동하여 선택...", "Maus bewegen zum Wählen...", "Déplacez le curseur...", "Mueve el cursor...", "Наведите для выбора..."],
  "搜索最近 50 条剪切板记录...": ["搜尋最近 50 條剪貼簿記錄...", "Search last 50 clipboard items...", "最新 50 件の履歴を検索...", "최근 50개 클립보드 검색...", "Letzte 50 Einträge durchsuchen...", "Rechercher (50 derniers)...", "Buscar en los últimos 50...", "Поиск по 50 записям..."],
  "无匹配记录": ["無符合記錄", "No matches", "一致する履歴なし", "일치하는 항목 없음", "Keine Treffer", "Aucun résultat", "Sin resultados", "Ничего не найдено"],
  "置顶（不被淘汰）": ["置頂（不被淘汰）", "Pin (keep from expiring)", "ピン留め（自動削除しない）", "고정 (자동 삭제 방지)", "Anheften (behalten)", "Épingler (conserver)", "Fijar (conservar)", "Закрепить"],
  "运行中": ["執行中", "Running", "稼働中", "실행 중", "Aktiv", "Actif", "Activo", "Работает"],
  "开启": ["開啟", "Start", "開始", "켜기", "Start", "Activer", "Iniciar", "Вкл"],
  "未开启接收": ["未開啟接收", "Receiver off", "受信オフ", "수신 꺼짐", "Empfang aus", "Réception arrêtée", "Recepción apagada", "Приём выкл."],
  "点击右上角「开启」启动服务": ["點擊右上角「開啟」啟動服務", "Click Start at top-right to enable", "右上の「開始」でサービス起動", "우측 상단 켜기를 눌러 시작", "Oben rechts auf Start klicken", "Cliquez sur Activer en haut", "Pulsa Iniciar arriba a la derecha", "Нажмите Вкл. справа сверху"],
  "开启接收": ["開啟接收", "Start Receiving", "受信を開始", "수신 시작", "Empfang starten", "Activer réception", "Iniciar recepción", "Включить приём"],
  "已复制局域网地址": ["已複製區域網路網址", "LAN URL copied", "LAN アドレスをコピー", "LAN 주소 복사됨", "LAN-Adresse kopiert", "Adresse LAN copiée", "URL LAN copiada", "LAN-адрес скопирован"],
  "日期无效": ["日期無效", "Invalid date", "無効な日付", "잘못된 날짜", "Ungültiges Datum", "Date invalide", "Fecha inválida", "Неверная дата"],
  "就是今天": ["就是今天", "Today!", "今日！", "오늘!", "Heute!", "Aujourd'hui !", "¡Hoy!", "Сегодня!"],
  "天后": ["天後", "d left", "日後", "일 후", "T.", "j", "d", "д"],
  "天前": ["天前", "d ago", "日前", "일 전", "T. her", "j", "d", "д"],
  "天": ["天", "d", "日", "일", "T.", "j", "d", "д"],
  "· 每年": ["· 每年", "· Yearly", "・毎年", "· 매년", "· Jährlich", "· Annuel", "· Anual", "· Ежегодно"],
  "· 每年重复": ["· 每年重複", "· Repeat yearly", "・毎年繰り返し", "· 매년 반복", "· Jährlich", "· Répéter chaque an", "· Repetir cada año", "· Каждый год"],
  "点击切换下一个倒数日": ["點擊切換下一個倒數日", "Click for next countdown", "クリックで次へ", "클릭하여 다음 디데이", "Klicken für nächsten", "Suivant", "Siguiente", "Следующий"],
  "点击置顶展示": ["點擊置頂展示", "Click to pin to top", "クリックで先頭表示", "클릭하여 상단 고정", "Oben anheften", "Épingler en haut", "Fijar arriba", "Закрепить"],
  "新增倒数日": ["新增倒數日", "Add Countdown", "カウントダウン追加", "디데이 추가", "Countdown hinzufügen", "Ajouter", "Añadir", "Добавить"],
  "设为主展示": ["設為主展示", "Set as primary", "メイン表示に設定", "대표로 설정", "Als Hauptanzeige", "Définir principal", "Principal", "Основной"],
  "事件名称 如 生日/发薪": ["事件名稱 如 生日/發薪", "Event name (e.g. Birthday)", "イベント名（誕生日など）", "일정 이름 (예: 생일)", "Name (z. B. Geburtstag)", "Nom (ex. Anniversaire)", "Evento (ej. Cumpleaños)", "Название события"],
  "快递": ["快遞", "Parcel", "荷物", "택배", "Paket", "Colis", "Envío", "Посылка"],
  "标准快递": ["標準快遞", "Standard Courier", "通常配送", "일반 택배", "Standardversand", "Standard", "Estándar", "Стандарт"],
  "已同步物流": ["已同步物流", "Tracking synced", "追跡情報を更新", "배송 정보 동기화됨", "Aktualisiert", "Suivi synchronisé", "Seguimiento actualizado", "Обновлено"],
  "接口同步失败": ["介面同步失敗", "API sync failed", "同期に失敗", "API 동기화 실패", "Sync fehlgeschlagen", "Échec API", "Error de API", "Ошибка API"],
  "点击右侧按钮跳转官网查询实时轨迹": ["點擊右側按鈕跳轉官網查詢即時軌跡", "Click right button to track on carrier site", "右ボタンから公式サイトで追跡", "오른쪽 버튼으로 공식 사이트 조회", "Rechts klicken für Live-Tracking", "Cliquez à droite pour suivre en ligne", "Pulsa a la derecha para rastrear", "Нажмите справа для отслеживания"],
  "点击切换下一个包裹": ["點擊切換下一個包裹", "Click for next package", "クリックで次の荷物", "다음 택배로 전환", "Nächstes Paket", "Colis suivant", "Siguiente paquete", "Следующая посылка"],
  "点击切换包裹状态": ["點擊切換包裹狀態", "Click to toggle status", "クリックで状態切替", "배송 상태 전환", "Status wechseln", "Changer le statut", "Cambiar estado", "Сменить статус"],
  "点击复制完整单号": ["點擊複製完整單號", "Click to copy tracking number", "クリックで追跡番号コピー", "운송장 번호 복사", "Sendungsnummer kopieren", "Copier le numéro", "Copiar número", "Копировать трек"],
  "点击复制单号": ["點擊複製單號", "Click to copy number", "クリックで番号コピー", "번호 복사", "Nummer kopieren", "Copier n°", "Copiar n.º", "Копировать"],
  "同步接口": ["同步介面", "Sync API", "同期 API", "동기화 API", "Sync-API", "API Synchro", "API", "API"],
  "自定义 HTTPS 查询接口": ["自訂 HTTPS 查詢介面", "Custom HTTPS Tracking API", "カスタム HTTPS 照会 API", "사용자 정의 HTTPS API", "Eigene HTTPS-API", "API HTTPS personnalisée", "API HTTPS personalizada", "Свой HTTPS API"],
  "可选：个人 HTTPS 查询接口模板（使用 {num} 占位单号）": ["可選：個人 HTTPS 查詢介面範本（使用 {num} 佔位單號）", "Optional: HTTPS API template using {num}", "任意：個人 HTTPS API（{num} で番号指定）", "선택: {num} 포함 HTTPS API 템플릿", "Optional: HTTPS-API-Vorlage mit {num}", "Optionnel : modèle HTTPS avec {num}", "Opcional: plantilla HTTPS con {num}", "Необяз.: шаблон HTTPS с {num}"],
  "删除包裹": ["刪除包裹", "Delete package", "荷物を削除", "택배 삭제", "Paket löschen", "Supprimer colis", "Eliminar envío", "Удалить"],
  "输入单号(自动识别)": ["輸入單號(自動辨識)", "Tracking # (auto-detect)", "追跡番号を入力", "운송장 번호 입력", "Sendungsnr. eingeben", "N° de suivi", "N.º de seguimiento", "Трек-номер"],
  "备注": ["備註", "Note", "メモ", "메모", "Notiz", "Note", "Nota", "Заметка"],
  "请输入有效单号": ["請輸入有效單號", "Enter a valid number", "有効な番号を入力", "유효한 번호를 입력하세요", "Gültige Nummer eingeben", "Numéro invalide", "Número no válido", "Введите номер"],
  "已复制单号": ["已複製單號", "Number copied", "番号をコピーしました", "번호 복사됨", "Nummer kopiert", "Numéro copié", "Número copiado", "Скопировано"],
  "仅支持 https:// 接口": ["僅支援 https:// 介面", "Only https:// URLs supported", "https:// のみ対応", "https:// 만 지원", "Nur https:// unterstützt", "Uniquement https://", "Solo https://", "Только https://"],
  "接口已保存": ["介面已儲存", "API saved", "API を保存しました", "API 저장됨", "API gespeichert", "API enregistrée", "API guardada", "API сохранён"],
  "已清除接口": ["已清除介面", "API cleared", "API をクリアしました", "API 삭제됨", "API entfernt", "API effacée", "API borrada", "API очищен"],
  "科技": ["科技", "Tech", "テック", "테크", "Tech", "Tech", "Tecno", "Техно"],
  "历史今天": ["歷史今天", "On This Day", "今日は何の日", "역사 속 오늘", "Heute in der Gesch.", "Ce jour-là", "Efemérides", "Этот день"],
  "热": ["熱", "Hot", "熱", "인기", "Heiß", "Chaud", "Top", "Топ"],
  "新": ["新", "New", "新", "신규", "Neu", "Nouv.", "Nuevo", "Нов."],
  "热议": ["熱議", "Buzz", "話題", "화제", "Diskutiert", "Débat", "Tend.", "Обсужд."],
  "推荐": ["推薦", "Pick", "おすすめ", "추천", "Tipp", "Choix", "Rec.", "Выбор"],
  "热门": ["熱門", "Hot", "人気", "인기", "Beliebt", "Pop.", "Pop.", "Хит"],
  "资讯": ["資訊", "News", "ニュース", "뉴스", "News", "Actu", "Notic.", "Новости"],
  "贴士": ["貼士", "Tip", "ヒント", "팁", "Tipp", "Astuce", "Consejo", "Совет"],
  "百科": ["百科", "Wiki", "百科", "백과", "Wiki", "Wiki", "Wiki", "Вики"],
  "下一条": ["下一條", "Next", "次へ", "다음", "Weiter", "Suivant", "Siguiente", "Далее"],
  "刷新榜单": ["重新整理榜單", "Refresh Feed", "リストを更新", "목록 새로고침", "Aktualisieren", "Actualiser", "Actualizar", "Обновить"],
  "点击切换榜单": ["點擊切換榜單", "Click to switch feed", "クリックで切替", "클릭하여 전환", "Feed wechseln", "Changer de flux", "Cambiar lista", "Сменить ленту"],
  "点击切换热榜频道": ["點擊切換熱榜頻道", "Click to switch channel", "クリックでチャンネル切替", "채널 전환", "Kanal wechseln", "Changer de chaîne", "Cambiar canal", "Сменить канал"],
  "今日热点正在同步，点击刷新获取实时榜单": ["今日熱點正在同步，點擊重新整理取得即時榜單", "Syncing trending topics — click refresh to update", "トレンドを同期中。更新ボタンで取得", "실시간 트렌드 동기화 중 — 새로고침 클릭", "Trends werden geladen – zum Aktualisieren klicken", "Synchronisation en cours — cliquez pour actualiser", "Sincronizando tendencias — pulsa actualizar", "Загрузка трендов — нажмите обновить"],
  "点击右上角刷新按钮同步今日历史大事件": ["點擊右上角重新整理按鈕同步今日歷史大事件", "Click refresh at top-right to load Today in History", "右上の更新ボタンで今日の歴史を取得", "우측 상단 새로고침으로 역사 속 오늘 불러오기", "Oben rechts aktualisieren für historische Ereignisse", "Cliquez en haut à droite pour charger", "Pulsa actualizar arriba a la derecha", "Нажмите обновить справа сверху"],
  "每日一言": ["每日一言", "Daily Quote", "今日の一言", "오늘의 한 줄", "Zitat des Tages", "Citation du jour", "Cita del día", "Цитата дня"],
  "点击复制": ["點擊複製", "Click to copy", "クリックでコピー", "클릭하여 복사", "Zum Kopieren klicken", "Cliquer pour copier", "Clic para copiar", "Копировать"],
  "已复制到剪贴板": ["已複製到剪貼簿", "Copied to clipboard", "クリップボードにコピーしました", "클립보드에 복사됨", "In Zwischenablage kopiert", "Copié dans le presse-papiers", "Copiado al portapapeles", "Скопировано в буфер"],
  "切换诗词 / 一言 / 成语": ["切換詩詞 / 一言 / 成語", "Switch Poetry / Quote / Idiom", "漢詩・一言・熟語を切替", "고시 / 명언 / 사자성어 전환", "Gedicht / Zitat / Idiom wechseln", "Poésie / Citation / Expression", "Cambiar Poesía / Cita / Modismo", "Стихи / Цитата / Идиома"],
  "古诗词赏析": ["古詩詞賞析", "Classical Poetry", "漢詩鑑賞", "고시 감상", "Klassische Poesie", "Poésie classique", "Poesía clásica", "Классическая поэзия"],
  "出处": ["出處", "Source", "出典", "출처", "Quelle", "Source", "Fuente", "Источник"],
  "搜索成语或释义关键词...": ["搜尋成語或釋義關鍵字...", "Search idioms or meanings...", "熟語や意味を検索...", "사자성어 또는 뜻 검색...", "Redewendungen suchen...", "Rechercher une expression...", "Buscar modismos...", "Поиск идиом..."],
  "新元": ["新元", "SGD", "SGD", "SGD", "SGD", "SGD", "SGD", "SGD"],
  "上证指数": ["上證指數", "SSE Composite", "上海総合", "상하이 종합", "SSE Composite", "SSE Composite", "SSE Composite", "SSE Composite"],
  "深证成指": ["深證成指", "SZSE Comp.", "深セン成分", "선전 성분", "SZSE Comp.", "SZSE Comp.", "SZSE Comp.", "SZSE Comp."],
  "创业板指": ["創業板指", "ChiNext", "創業板指数", "창업판 지수", "ChiNext", "ChiNext", "ChiNext", "ChiNext"],
  "离线缓存": ["離線快取", "Cached", "キャッシュ", "캐시됨", "Gecacht", "En cache", "En caché", "Из кэша"],
  "实时汇率": ["即時匯率", "Live FX", "最新レート", "실시간 환율", "Live-Kurs", "Taux en direct", "En vivo", "Курс онлайн"],
  "最新调价": ["最新調價", "Latest Price", "最新価格", "최신 유가", "Aktuell", "Dernier prix", "Último precio", "Актуально"],
  "点击切换 A股 / 汇率 / 油价": ["點擊切換 A股 / 匯率 / 油價", "Switch Stocks / FX / Fuel", "株式・為替・燃料を切替", "주식 / 환율 / 유가 전환", "Aktien / Kurse / Sprit wechseln", "Bourse / Devises / Carburant", "Bolsa / Divisas / Gasolina", "Акции / Валюты / Топливо"],
  "点击切换自选项目": ["點擊切換自選項目", "Click to switch item", "クリックで項目切替", "항목 전환", "Eintrag wechseln", "Changer d'élément", "Cambiar elemento", "Сменить пункт"],
  "点击切换下一只自选股": ["點擊切換下一隻自選股", "Click for next stock", "クリックで次の銘柄", "다음 종목으로 전환", "Nächste Aktie", "Action suivante", "Siguiente acción", "Следующая акция"],
  "切换模式": ["切換模式", "Switch Mode", "モード切替", "모드 전환", "Modus wechseln", "Changer de mode", "Cambiar modo", "Сменить режим"],
  "刷新数据": ["重新整理資料", "Refresh Data", "データを更新", "데이터 새로고침", "Daten aktualisieren", "Actualiser", "Actualizar datos", "Обновить данные"],
  "92# 汽油": ["92# 汽油", "92# Petrol", "92# ガソリン", "92# 휘발유", "92# Benzin", "Essence 92#", "Gasolina 92#", "АИ-92"],
  "95# 汽油": ["95# 汽油", "95# Petrol", "95# ガソリン", "95# 휘발유", "95# Benzin", "Essence 95#", "Gasolina 95#", "АИ-95"],
  "89# 汽油": ["89# 汽油", "89# Petrol", "89# ガソリン", "89# 휘발유", "89# Benzin", "Essence 89#", "Gasolina 89#", "АИ-89"],
  "0# 柴油": ["0# 柴油", "0# Diesel", "0# 軽油", "0# 경유", "0# Diesel", "Diesel 0#", "Diésel 0#", "Дизель 0#"],
  "移除自选": ["移除自選", "Remove", "削除", "제거", "Entfernen", "Retirer", "Quitar", "Удалить"],
  "添加代码 如 600519 / 300750": ["新增代碼 如 600519 / 300750", "Add ticker (e.g. 600519)", "銘柄コードを追加 (例: 600519)", "종목 코드 추가 (예: 600519)", "Code hinzufügen (z. B. 600519)", "Code action (ex. 600519)", "Código (ej. 600519)", "Тикер (напр. 600519)"],
  "常用标号": ["常用標號", "Regular", "レギュラー", "일반", "Normal", "Standard", "Regular", "Обычный"],
  "高压缩比": ["高壓縮比", "Premium", "ハイオク", "고급", "Super", "Super", "Premium", "Премиум"],
  "经济标号": ["經濟標號", "Economy", "エコノミー", "경제형", "Spar", "Éco", "Económico", "Эконом"],
  "车用柴油": ["車用柴油", "Diesel", "ディーゼル", "디젤", "Diesel", "Gazole", "Diésel", "Дизель"],
  "立即刷新": ["立即重新整理", "Refresh Now", "今すぐ更新", "지금 새로고침", "Jetzt aktualisieren", "Actualiser", "Actualizar", "Обновить"],
  "代码格式 6 位数字": ["代碼格式 6 位數字", "Must be 6 digits", "6桁の数字を入力", "6자리 숫자를 입력하세요", "6-stelliger Code", "6 chiffres requis", "Debe tener 6 dígitos", "Нужно 6 цифр"],
  "已暂停": ["已暫停", "Paused", "一時停止", "일시정지", "Pausiert", "En pause", "En pausa", "Пауза"],
  "开始休息": ["開始休息", "Start Break", "休憩を開始", "휴식 시작", "Pause starten", "Commencer pause", "Iniciar descanso", "Начать перерыв"],
  "分钟": ["分鐘", "min", "分", "분", "Min.", "min", "min", "мин"],
  "点击归零": ["點擊歸零", "Click to reset", "クリックでリセット", "클릭하여 초기화", "Zum Zurücksetzen klicken", "Réinitialiser", "Restablecer", "Сбросить"],
  "正在匹配同步歌词...": ["正在比對同步歌詞...", "Searching synced lyrics...", "同期歌詞を検索中...", "동기화 가사 검색 중...", "Suche Liedtext...", "Recherche des paroles...", "Buscando letras...", "Поиск текста..."],
  "暂无同步歌词 · 点击重新匹配": ["暫無同步歌詞 · 點擊重新比對", "No lyrics found · Click to retry", "歌詞なし・クリックで再検索", "가사 없음 · 클릭하여 재검색", "Kein Text · Zum Wiederholen klicken", "Aucune parole · Réessayer", "Sin letra · Clic para reintentar", "Нет текста · Повторить"],
  "未命名曲目": ["未命名曲目", "Untitled Track", "無題のトラック", "제목 없는 트랙", "Unbenannter Titel", "Titre inconnu", "Sin título", "Без названия"],
  "在这里随手记录灵感、代码片段或临时备忘...": ["在這裡隨手記錄靈感、程式碼片段或臨時備忘...", "Jot down ideas, snippets, or quick memos here...", "アイデアやメモをここに自由に記録...", "아이디어, 코드 조각, 메모를 자유롭게 적어두세요...", "Ideen, Snippets oder Notizen hier festhalten...", "Notez vos idées, extraits ou mémos ici...", "Anota ideas, fragmentos o notas aquí...", "Записывайте идеи, заметки или фрагменты кода..."],
  "一大两小": ["一大兩小", "1+2 Grid", "1大2小", "1+2 레이아웃", "1+2 Raster", "Grille 1+2", "1+2", "1+2"],
  "四宫格": ["四宮格", "2×2 Grid", "4分割", "2×2 그리드", "2×2 Raster", "Grille 2×2", "2×2", "2×2"],
  "点击格子右上角「选择」换图": ["點擊格子右上角「選擇」換圖", "Click Choose on top-right of a tile to change photo", "各マスの右上「選択」から写真を変更", "각 칸 우측 상단 선택으로 사진 변경", "Oben rechts auf Wählen klicken zum Ändern", "Cliquez sur Choisir en haut à droite", "Pulsa Elegir arriba a la derecha", "Нажмите Выбрать справа сверху"],
  "精选风光": ["精選風光", "Landscapes", "絶景", "풍경", "Landschaft", "Paysages", "Paisajes", "Пейзажи"],
  "治愈猫咪": ["治癒貓咪", "Cute Cats", "猫", "고양이", "Katzen", "Chats", "Gatos", "Котики"],
  "元气萌犬": ["元氣萌犬", "Cute Dogs", "犬", "강아지", "Hunde", "Chiens", "Perros", "Собачки"],
  "点击切换画报主题": ["點擊切換畫報主題", "Click to switch theme", "クリックでテーマ切替", "테마 전환", "Thema wechseln", "Changer de thème", "Cambiar tema", "Сменить тему"],
  "切换画报频道": ["切換畫報頻道", "Switch Gallery", "チャンネル切替", "채널 전환", "Kanal wechseln", "Changer de galerie", "Cambiar galería", "Сменить канал"],
  "浏览器打开高清原图": ["瀏覽器開啟高畫質原圖", "Open HD original in browser", "ブラウザで高画質原画を開く", "브라우저에서 원본 열기", "Original in HD öffnen", "Ouvrir l'original HD", "Abrir original HD", "Открыть оригинал HD"],
  "点击切换星座": ["點擊切換星座", "Click to switch sign", "クリックで星座切替", "별자리 전환", "Sternzeichen wechseln", "Changer de signe", "Cambiar signo", "Сменить знак"],
  "上一个星座": ["上一個星座", "Previous sign", "前の星座", "이전 별자리", "Vorheriges Zeichen", "Signe précédent", "Signo anterior", "Предыдущий знак"],
  "下一个星座": ["下一個星座", "Next sign", "次の星座", "다음 별자리", "Nächstes Zeichen", "Signe suivant", "Siguiente signo", "Следующий знак"],
  "湖蓝": ["湖藍", "Lake Blue", "レイクブルー", "레이크 블루", "Seeblau", "Bleu lac", "Azul lago", "Голубой"],
  "暖橘": ["暖橘", "Warm Orange", "オレンジ", "웜 오렌지", "Orange", "Orange", "Naranja", "Оранжевый"],
  "月白": ["月白", "Moon White", "ムーンホワイト", "문 화이트", "Mondweiß", "Blanc lune", "Blanco luna", "Лунно-белый"],
  "松绿": ["松綠", "Pine Green", "パイングリーン", "파인 그린", "Tannengrün", "Vert pin", "Verde pino", "Хвойный"],
  "丁香紫": ["丁香紫", "Lilac", "ライラック", "라일락", "Flieder", "Lilas", "Lila", "Сиреневый"],
  "琥珀金": ["琥珀金", "Amber Gold", "アンバー", "앰버 골드", "Bernstein", "Ambre", "Ámbar", "Янтарный"],
  "雾灰": ["霧灰", "Mist Gray", "ミストグレー", "미스트 그레이", "Nebelgrau", "Gris brume", "Gris niebla", "Дымчатый"],
  "珊瑚红": ["珊瑚紅", "Coral Red", "コーラル", "코랄 레드", "Koralle", "Corail", "Coral", "Коралловый"],
  "文件": ["檔案", "Files", "ファイル", "파일", "Dateien", "Fichiers", "Archivos", "Файлы"],
  "任务管理": ["工作管理員", "Task Mgr", "タスク管理", "작업 관리자", "Task-Mgr", "Gestion.", "Tareas", "Диспетчер"],
  "画图": ["小畫家", "Paint", "ペイント", "그림판", "Paint", "Paint", "Paint", "Paint"],
  "远程桌面": ["遠端桌面", "RDP", "リモート", "원격 데스크톱", "Remotedesk.", "Bureau dist.", "Escritorio rem.", "RDP"],
  "控制面板": ["控制台", "Control Panel", "コントロール", "제어판", "Systemst.", "Panneau", "Panel control", "Панель упр."],
  "命令行": ["命令提示字元", "CMD", "コマンド", "명령줄", "CMD", "CMD", "Consola", "CMD"],
  "磁盘清理": ["磁碟清理", "Disk Cleanup", "ディスク整理", "디스크 정리", "Bereinigung", "Nettoyage", "Liberador", "Очистка диска"],
  "系统信息": ["系統資訊", "Sys Info", "システム情報", "시스템 정보", "Systeminfo", "Infos sys.", "Info sistema", "Сведения"],
  "名称": ["名稱", "Name", "名前", "이름", "Name", "Nom", "Nombre", "Имя"],
  "网址 https://... 或程序命令": ["網址 https://... 或程式命令", "URL https://... or command", "URL またはコマンド", "URL 또는 프로그램 명령", "URL oder Befehl", "URL ou commande", "URL o comando", "URL или команда"],
  "应用": ["應用", "App", "アプリ", "앱", "App", "App", "App", "Прил."],
  "一般": ["一般", "Fair", "普通", "보통", "Mittel", "Moyen", "Regular", "Средний"],
  "按需 HTTPS 查询": ["按需 HTTPS 查詢", "On-demand HTTPS lookup", "オンデマンド HTTPS 照会", "요청 시 HTTPS 조회", "HTTPS-Abfrage bei Bedarf", "Requête HTTPS à la demande", "Consulta HTTPS bajo demanda", "HTTPS-запрос по клику"],
  "公网地址": ["公網位址", "Public IP", "グローバル IP", "공인 IP", "Öffentliche IP", "IP publique", "IP pública", "Внешний IP"],
  "请检查网络连接": ["請檢查網路連線", "Check network connection", "ネットワークを確認してください", "네트워크 연결을 확인하세요", "Netzwerkverbindung prüfen", "Vérifiez la connexion", "Revisa tu conexión", "Проверьте сеть"],
  "未获取到译文": ["未取得譯文", "No translation returned", "翻訳を取得できません", "번역 결과 없음", "Keine Übersetzung", "Aucune traduction", "Sin traducción", "Нет перевода"],
  "翻译请求超时，请稍后重试": ["翻譯請求逾時，請稍後重試", "Translation timed out, retry later", "翻訳がタイムアウトしました", "번역 시간 초과, 다시 시도하세요", "Zeitüberschreitung", "Délai dépassé", "Tiempo agotado", "Тайм-аут перевода"],
  "请输入 http(s):// 开头网址": ["請輸入 http(s):// 開頭網址", "Enter URL starting with http(s)://", "http(s):// で始まる URL を入力", "http(s):// 로 시작하는 URL 입력", "URL mit http(s):// eingeben", "URL commençant par http(s)://", "URL con http(s)://", "Введите http(s):// URL"],
  "生成中...": ["產生中...", "Generating...", "生成中...", "생성 중...", "Erstelle...", "Génération...", "Generando...", "Создание..."],
  "生成中": ["產生中", "Working", "生成中", "생성 중", "Läuft", "En cours", "Creando", "Создание"],
  "生成失败": ["產生失敗", "Failed", "生成失敗", "생성 실패", "Fehlgeschlagen", "Échec", "Error", "Ошибка"],
  "请求超时，请重试": ["請求逾時，請重試", "Request timed out", "タイムアウトしました", "요청 시간 초과", "Zeitüberschreitung", "Délai dépassé", "Tiempo agotado", "Тайм-аут"],
  "点击复制强密码": ["點擊複製強密碼", "Click to copy password", "クリックでパスワードコピー", "클릭하여 비밀번호 복사", "Passwort kopieren", "Copier le mot de passe", "Copiar contraseña", "Копировать пароль"],
  "生成新密码": ["產生新密碼", "New Password", "新規生成", "새 비밀번호", "Neu generieren", "Nouveau", "Nuevo", "Новый"],
  "切换密码 / 二维码": ["切換密碼 / 二維碼", "Switch Password / QR", "パスワード / QR 切替", "비밀번호 / QR 전환", "Passwort / QR wechseln", "Mot de passe / QR", "Contraseña / QR", "Пароль / QR"],
  "重新生成": ["重新產生", "Regenerate", "再生成", "다시 생성", "Neu", "Régénérer", "Regenerar", "Обновить"],
  "输入网址或文本生成本地二维码...": ["輸入網址或文字產生本機二維碼...", "Enter URL or text for local QR...", "URL またはテキストを入力...", "QR 생성할 URL/텍스트 입력...", "URL oder Text für QR-Code...", "URL ou texte pour QR code...", "URL o texto para QR...", "URL или текст для QR..."],
  "输入链接或文字，本地即时生成 SVG 二维码": ["輸入連結或文字，本機即時產生 SVG 二維碼", "Type URL or text to generate local SVG QR", "リンクや文字からローカルで SVG QR を生成", "URL/텍스트 입력 시 로컬 SVG QR 생성", "Text/URL für lokalen SVG-QR-Code", "Texte ou URL pour QR SVG local", "Texto o URL para QR SVG local", "Текст или URL для локального QR"],
  "输入中文或英文...": ["輸入中文或英文...", "Type Chinese or English...", "中国語または英語を入力...", "중국어 또는 영어 입력...", "Chinesisch oder Englisch...", "Chinois ou anglais...", "Chino o inglés...", "Китайский или английский..."],
  "译...": ["譯...", "...", "...", "...", "...", "...", "...", "..."],
  "点击复制结果": ["點擊複製結果", "Click to copy result", "クリックで結果をコピー", "결과 복사", "Ergebnis kopieren", "Copier le résultat", "Copiar resultado", "Копировать результат"],
  "选择上方转换动作": ["選擇上方轉換動作", "Pick an action above", "上の変換ボタンを選択", "위의 변환 동작 선택", "Aktion oben wählen", "Choisir une action", "Elige una acción", "Выберите действие"],
  "点击复制 IP": ["點擊複製 IP", "Click to copy IP", "クリックで IP コピー", "IP 복사", "IP kopieren", "Copier l'IP", "Copiar IP", "Копировать IP"],
  "缩短": ["縮短", "Shorten", "短縮", "단축", "Kürzen", "Raccourcir", "Acortar", "Сократить"],
  "点击复制短链": ["點擊複製短鏈", "Click to copy short URL", "クリックで短縮 URL コピー", "단축 URL 복사", "Kurz-URL kopieren", "Copier l'URL", "Copiar URL", "Копировать ссылку"],
  "文本与翻译": ["文字與翻譯", "Text & Translate", "テキスト変換・翻訳", "텍스트 및 번역", "Text & Übersetzer", "Texte et traduction", "Texto y traducción", "Текст и перевод"],
  "点击复制密码": ["點擊複製密碼", "Click to copy password", "クリックでパスワードコピー", "비밀번호 복사", "Passwort kopieren", "Copier mot de passe", "Copiar contraseña", "Копировать пароль"],
  "点击密码或右侧按钮复制": ["點擊密碼或右側按鈕複製", "Click password or button to copy", "パスワードまたは右ボタンでコピー", "비밀번호 또는 오른쪽 버튼으로 복사", "Passwort oder Button zum Kopieren", "Cliquez pour copier", "Haz clic para copiar", "Нажмите для копирования"],
  "输入待转换或翻译的文本...": ["輸入待轉換或翻譯的文字...", "Enter text to convert or translate...", "変換・翻訳するテキストを入力...", "변환 또는 번역할 텍스트 입력...", "Text zum Konvertieren/Übersetzen...", "Texte à convertir ou traduire...", "Texto para convertir o traducir...", "Введите текст для перевода..."],
  "中英互译": ["中英互譯", "ZH↔EN", "中英翻訳", "중영 번역", "ZH↔EN", "ZH↔EN", "ZH↔EN", "ZH↔EN"],
  "点击复制输出结果": ["點擊複製輸出結果", "Click to copy output", "クリックで出力をコピー", "출력 결과 복사", "Ausgabe kopieren", "Copier la sortie", "Copiar salida", "Копировать вывод"],
  "转换结果将显示在此，点击可一键复制": ["轉換結果將顯示在此，點擊可一鍵複製", "Output appears here — click to copy", "結果がここに表示されます（クリックでコピー）", "결과가 여기에 표시됩니다 (클릭하여 복사)", "Ergebnis erscheint hier – zum Kopieren klicken", "Le résultat s'affiche ici — cliquer pour copier", "El resultado aparece aquí — clic para copiar", "Результат появится здесь — клик для копирования"],
  "立即查询": ["立即查詢", "Query", "照会", "조회", "Prüfen", "Vérifier", "Consultar", "Проверить"],
  "输入 https:// 长网址...": ["輸入 https:// 長網址...", "Enter https:// URL...", "https:// 長い URL を入力...", "https:// 긴 URL 입력...", "https:// lange URL...", "URL https:// longue...", "URL larga https://...", "Длинный URL https://..."],
  "生成结果将显示在此，点击复制": ["產生結果將顯示在此，點擊複製", "Short URL appears here — click to copy", "生成結果がここに表示されます", "생성 결과가 여기에 표시됩니다", "Ergebnis erscheint hier", "Résultat ici — cliquer pour copier", "Resultado aquí — clic para copiar", "Результат появится здесь"],
  "已复制密码": ["已複製密碼", "Password copied", "パスワードをコピー", "비밀번호 복사됨", "Passwort kopiert", "Mot de passe copié", "Contraseña copiada", "Пароль скопирован"],
  "编码失败": ["編碼失敗", "Encoding failed", "エンコード失敗", "인코딩 실패", "Kodierung fehlgeschlagen", "Échec encodage", "Error al codificar", "Ошибка кодирования"],
  "无效 Base64 文本": ["無效 Base64 文字", "Invalid Base64", "無効な Base64", "잘못된 Base64", "Ungültiges Base64", "Base64 invalide", "Base64 inválido", "Неверный Base64"],
  "已复制结果": ["已複製結果", "Result copied", "結果をコピー", "결과 복사됨", "Ergebnis kopiert", "Résultat copié", "Resultado copiado", "Скопировано"],
  "已复制 IP": ["已複製 IP", "IP copied", "IP をコピー", "IP 복사됨", "IP kopiert", "IP copiée", "IP copiada", "IP скопирован"],
  "新增提醒事项...": ["新增提醒事項...", "Add reminder...", "リマインダーを追加...", "미리 알림 추가...", "Erinnerung hinzufügen...", "Ajouter un rappel...", "Añadir recordatorio...", "Добавить напоминание..."],
  "可选：到点自动弹出全局通知": ["可選：到點自動彈出全域通知", "Optional: notify when due", "任意：指定時刻に通知", "선택: 시간 도달 시 자동 알림", "Optional: Benachrichtigung bei Fälligkeit", "Optionnel : alerte à l'échéance", "Opcional: avisar al vencer", "Необяз.: уведомить в срок"],
  "全部完成": ["全部完成", "All done", "すべて完了", "모두 완료", "Alles erledigt", "Tout terminé", "Todo listo", "Всё готово"],
  "系统静音": ["系統靜音", "System Mute", "システム消音", "시스템 음소거", "Stummschalten", "Muet système", "Silenciar", "Без звука"],
  "静音": ["靜音", "Mute", "消音", "음소거", "Stumm", "Muet", "Silencio", "Тихо"],
  "已静音": ["已靜音", "Muted", "消音中", "음소거됨", "Stumm", "Muet", "Silenciado", "Без звука"],
  "正常发声": ["正常發聲", "Sound On", "音声オン", "소리 켜짐", "Ton an", "Son actif", "Con sonido", "Звук вкл."],
  "免通知模式": ["免通知模式", "Do Not Disturb", "おやすみモード", "방해 금지 모드", "Nicht stören", "Ne pas déranger", "No molestar", "Не беспокоить"],
  "免通知": ["免通知", "DND", "通知オフ", "알림 끔", "Ruhe", "NPD", "No mol.", "Тишина"],
  "已免打扰": ["已免打擾", "DND On", "通知停止中", "방해 금지 켜짐", "Stumm", "Actif", "Activado", "Включено"],
  "正常提醒": ["正常提醒", "Alerts On", "通知オン", "알림 켜짐", "Benachr. an", "Alertes actives", "Avisos activos", "Увед. вкл."],
  "默认策略": ["預設策略", "Default", "既定", "기본값", "Standard", "Par défaut", "Predet.", "По умолч."],
  "已开启": ["已開啟", "Enabled", "オン", "켜짐", "Aktiviert", "Activé", "Activado", "Включено"],
  "已关闭": ["已關閉", "Disabled", "オフ", "꺼짐", "Deaktiviert", "Désactivé", "Desactivado", "Выключено"],
  "系统深色": ["系統深色", "Dark Mode", "ダークモード", "다크 모드", "Dunkelmodus", "Mode sombre", "Modo oscuro", "Тёмная тема"],
  "深色模式": ["深色模式", "Dark Mode", "ダークモード", "다크 모드", "Dunkelmodus", "Mode sombre", "Modo oscuro", "Тёмная тема"],
  "浅色模式": ["淺色模式", "Light Mode", "ライトモード", "라이트 모드", "Hellmodus", "Mode clair", "Modo claro", "Светлая тема"],
  "清内存": ["清記憶體", "Free RAM", "メモリ解放", "메모리", "RAM frei", "RAM", "RAM", "ОЗУ"],
  "一键释放": ["一鍵釋放", "One-click free", "ワンクリック解放", "원클릭 정리", "Ein-Klick", "En un clic", "Un clic", "В 1 клик"],
  "一键锁屏": ["一鍵鎖定", "Lock PC", "画面ロック", "화면 잠금", "Sperren", "Verrouiller", "Bloquear", "Блокировка"],
  "立即锁定": ["立即鎖定", "Lock now", "今すぐロック", "즉시 잠금", "Jetzt sperren", "Verrouiller", "Bloquear ya", "Заблокировать"],
  "电脑睡眠": ["電腦睡眠", "Sleep PC", "スリープ", "절전 모드", "Energie sparen", "Mettre en veille", "Suspender", "Спящий режим"],
  "双击确认": ["雙擊確認", "Click twice", "2回クリック確認", "두 번 클릭", "Doppelklick", "Double-clic", "Doble clic", "2 клика"],
  "电脑休眠": ["電腦休眠", "Hibernate", "休止状態", "최대 절전", "Ruhezustand", "Veille prolongée", "Hibernar", "Гибернация"],
  "系统未启用": ["系統未啟用", "Disabled in OS", "OS で無効", "시스템 미사용", "Deaktiviert", "Désactivé", "Desactivado", "Отключено"],
  "存盘休眠": ["存檔休眠", "Save to disk", "ディスク保存", "디스크 저장", "Auf Festplatte", "Sur disque", "En disco", "На диск"],
  "关闭电脑": ["關閉電腦", "Shut Down", "シャットダウン", "시스템 종료", "Herunterfahren", "Éteindre", "Apagar PC", "Выключение"],
  "需二次确认": ["需二次確認", "Confirm twice", "再クリックで確認", "재확인 필요", "Bestätigen", "Confirmer", "Confirmar", "Подтвердить"],
  "再点确认": ["再點確認", "Click to confirm", "もう一度クリック", "다시 클릭 확인", "Erneut klicken", "Re-cliquer", "Pulsa otra vez", "Нажмите ещё"],
  "3秒后取消": ["3秒後取消", "Cancels in 3s", "3秒後に取消", "3초 후 취소", "Abbruch in 3s", "Annule en 3 s", "Cancela en 3 s", "Отмена 3 с"],
  "现在": ["現在", "Now", "現在", "지금", "Jetzt", "Maint.", "Ahora", "Сейчас"],
  "我的城市": ["我的城市", "My cities", "登録した都市", "내 도시", "Meine Städte", "Mes villes", "Mis ciudades", "Мои города"],
  "切换城市": ["切換城市", "Change City", "都市を変更", "도시 변경", "Stadt ändern", "Changer de ville", "Cambiar ciudad", "Сменить город"],
  "输入城市名或经纬度...": ["輸入城市名或經緯度...", "City name or lat,lon...", "都市名または緯度経度...", "도시명 또는 좌표...", "Stadt oder Koordinaten...", "Ville ou coordonnées...", "Ciudad o coordenadas...", "Город или координаты..."],
  "天气已更新": ["天氣已更新", "Weather updated", "天気を更新しました", "날씨 업데이트됨", "Wetter aktualisiert", "Météo mise à jour", "Clima actualizado", "Погода обновлена"],
  "刷新失败": ["重新整理失敗", "Refresh failed", "更新に失敗しました", "새로고침 실패", "Aktualisierung fehlgeschlagen", "Échec actualisation", "Error al actualizar", "Ошибка обновления"],
  "微风": ["微風", "Breeze", "微風", "미풍", "Brise", "Brise", "Brisa", "Бриз"],
  "东南风": ["東南風", "SE Wind", "南東の風", "남동풍", "SO-Wind", "Vent SE", "Viento SE", "ЮВ ветер"],
  "东北风": ["東北風", "NE Wind", "北東の風", "북동풍", "NO-Wind", "Vent NE", "Viento NE", "СВ ветер"],
  "西南风": ["西南風", "SW Wind", "南西の風", "남서풍", "SW-Wind", "Vent SO", "Viento SO", "ЮЗ ветер"],
  "西北风": ["西北風", "NW Wind", "北西の風", "북서풍", "NW-Wind", "Vent NO", "Viento NO", "СЗ ветер"],
  "东风": ["東風", "E Wind", "東の風", "동풍", "O-Wind", "Vent E", "Viento E", "В ветер"],
  "南风": ["南風", "S Wind", "南の風", "남풍", "S-Wind", "Vent S", "Viento S", "Ю ветер"],
  "西风": ["西風", "W Wind", "西の風", "서풍", "W-Wind", "Vent O", "Viento O", "З ветер"],
  "北风": ["北風", "N Wind", "北の風", "북풍", "N-Wind", "Vent N", "Viento N", "С ветер"],
  // Additional UI, plugin, and fallback phrases
  "微信入群二维码": ["微信入群二維碼", "WeChat Group QR", "WeChat グループ QR", "위챗 그룹 QR", "WeChat-Gruppen-QR", "QR groupe WeChat", "QR grupo WeChat", "QR группы WeChat"],
  "微信收款码": ["微信收款碼", "WeChat Pay QR", "WeChat Pay QR", "위챗 페이 QR", "WeChat-Pay-QR", "QR WeChat Pay", "QR WeChat Pay", "QR WeChat Pay"],
  "微信用户交流群": ["微信用戶交流群", "WeChat User Group", "WeChat ユーザーグループ", "위챗 사용자 그룹", "WeChat-Nutzergruppe", "Groupe WeChat", "Grupo de usuarios WeChat", "Чат пользователей WeChat"],
  "系统通知访问权限未开启，": ["系統通知存取權限未開啟，", "System notification access is disabled, ", "システム通知アクセスが無効です。", "시스템 알림 권한이 꺼져 있습니다. ", "Benachrichtigungszugriff deaktiviert, ", "Accès aux notifications désactivé, ", "Acceso a notificaciones desactivado, ", "Доступ к уведомлениям отключён, "],
  "已激活 Pro 专业版，感谢支持！": ["已啟用 Pro 專業版，感謝支援！", "Pro license activated. Thank you!", "Pro ライセンス認証済み。ありがとうございます！", "Pro 라이선스가 활성화되었습니다. 감사합니다!", "Pro-Lizenz aktiviert. Vielen Dank!", "Licence Pro activée. Merci !", "Licencia Pro activada. ¡Gracias!", "Лицензия Pro активирована. Спасибо!"],
  "读": ["讀", "R", "読", "읽기", "L", "L", "L", "Чт"],
  "写": ["寫", "W", "書", "쓰기", "S", "É", "E", "Зп"],
  "日出": ["日出", "Sunrise", "日の出", "일출", "Sonnenaufgang", "Lever", "Amanecer", "Восход"],
  "日落": ["日落", "Sunset", "日の入り", "일몰", "Sonnenuntergang", "Coucher", "Atardecer", "Закат"],
  "释义": ["釋義", "Meaning", "意味", "뜻풀이", "Bedeutung", "Sens", "Significado", "Значение"],
  "例句": ["例句", "Example", "例文", "예문", "Beispiel", "Exemple", "Ejemplo", "Пример"],
  "移动鼠标选择颜色 · 单击确认 · Esc 取消": ["移動滑鼠選擇顏色 · 單擊確認 · Esc 取消", "Move cursor to pick · Click to confirm · Esc to cancel", "マウスで色を選択・クリックで確定・Esc でキャンセル", "마우스로 색상 선택 · 클릭하여 확인 · Esc 취소", "Maus bewegen · Klick bestätigt · Esc bricht ab", "Déplacer pour choisir · Clic confirmer · Échap annuler", "Mueve para elegir · Clic confirmar · Esc cancelar", "Наведите на цвет · Клик — выбор · Esc — отмена"],
  "已复制短链": ["已複製短鏈", "Short URL copied", "短縮 URL をコピーしました", "단축 URL 복사됨", "Kurz-URL kopiert", "Lien court copié", "Enlace corto copiado", "Короткая ссылка скопирована"],
  "Hello MinusOne 桌面负一屏": ["Hello MinusOne 桌面負一屏", "Hello MinusOne Sidebar", "Hello MinusOne サイドバー", "Hello MinusOne 사이드바", "Hello MinusOne Seitenleiste", "Hello MinusOne Barre latérale", "Hello MinusOne Barra lateral", "Hello MinusOne Боковая панель"],
  "回顾今日核心待办事项": ["回顧今日核心待辦事項", "Review today's key tasks", "今日の重要タスクを確認", "오늘의 핵심 할 일 점검", "Heutige Hauptaufgaben prüfen", "Revoir les tâches clés du jour", "Revisar tareas clave de hoy", "Проверить главные задачи дня"],
  "整理桌面小组件布局": ["整理桌面小元件版面", "Organize desktop widget layout", "ウィジェットのレイアウトを整理", "위젯 레이아웃 정리", "Widget-Layout ordnen", "Organiser la disposition des widgets", "Organizar diseño de widgets", "Упорядочить виджеты"],
  "起身喝水与远眺休息": ["起身喝水與遠眺休息", "Stand up, hydrate & rest eyes", "立ち上がって水分補給と目の休憩", "일어나 물 마시고 눈 휴식", "Aufstehen, trinken & Augen ausruhen", "Se lever, boire et reposer les yeux", "Levantarse, hidratarse y descansar", "Встать, попить воды и размяться"],
  "年度旅行计划": ["年度旅行計畫", "Annual Travel Plan", "年間旅行プラン", "연간 여행 계획", "Jahresreiseplan", "Voyage annuel", "Plan de viaje anual", "План путешествий"],
  "阶段目标冲刺": ["階段目標衝刺", "Milestone Sprint", "マイルストーン目標", "단계 목표 스프린트", "Meilenstein-Sprint", "Sprint d'étape", "Meta de etapa", "Спринт этапа"],
  "今日必应 · 视界风景": ["今日必應 · 視界風景", "Bing Daily · Scenic View", "Bing 今日の風景", "Bing 오늘의 풍경", "Bing Täglich · Landschaft", "Bing du jour · Paysage", "Bing diario · Paisaje", "Bing дня · Пейзаж"],
  "元气满满 · 每日萌犬": ["元氣滿滿 · 每日萌犬", "Daily Cute Dog", "今日のわんこ", "오늘의 강아지", "Süßer Hund des Tages", "Chien mignon du jour", "Perro del día", "Собачка дня"],
  "元气萌犬 · 随机邂逅": ["元氣萌犬 · 隨機邂逅", "Random Cute Dog", "ランダムわんこ", "랜덤 강아지", "Zufälliger Hund", "Chien aléatoire", "Perro aleatorio", "Случайный пёсик"],
  "光影绘卷 · 精选插画": ["光影繪卷 · 精選插畫", "Featured Illustration", "厳選イラスト", "추천 일러스트", "Ausgewählte Illustration", "Illustration sélectionnée", "Ilustración destacada", "Подборка иллюстраций"],
  "山海风光 · 摄影精选": ["山海風光 · 攝影精選", "Featured Photography", "厳選フォト", "추천 사진", "Ausgewählte Fotografie", "Photo sélectionnée", "Fotografía destacada", "Подборка фото"],
  "治愈猫咪 · 随机邂逅": ["治癒貓咪 · 隨機邂逅", "Random Cute Cat", "ランダムにゃんこ", "랜덤 고양이", "Zufällige Katze", "Chat aléatoire", "Gato aleatorio", "Случайный котик"],
  "治愈系 · 每日萌猫": ["治癒系 · 每日萌貓", "Daily Cute Cat", "今日のにゃんこ", "오늘의 고양이", "Süße Katze des Tages", "Chat mignon du jour", "Gato del día", "Котик дня"],
  "精选插画 · 随机绘卷": ["精選插畫 · 隨機繪卷", "Random Illustration", "ランダムイラスト", "랜덤 일러스트", "Zufällige Illustration", "Illustration aléatoire", "Ilustración aleatoria", "Случайная иллюстрация"],
  "山野 · 晨雾": ["山野 · 晨霧", "Mountain · Morning Mist", "山野・朝霧", "산과 아침 안개", "Berge · Morgennebel", "Montagne · Brume", "Montaña · Niebla", "Горы · Утренний туман"],
  "暮色 · 晚风": ["暮色 · 晚風", "Dusk · Evening Breeze", "夕暮れ・夜風", "황혼 · 저녁 바람", "Abendrot · Brise", "Crépuscule · Brise", "Ocaso · Brisa", "Сумерки · Вечерний бриз"],
  "海岸 · 蓝调": ["海岸 · 藍調", "Coast · Blue Hour", "海岸・ブルーアワー", "해안 · 블루 아워", "Küste · Blaue Stunde", "Côte · Heure bleue", "Costa · Hora azul", "Побережье · Синий час"],
  "西湖 · 黄昏": ["西湖 · 黃昏", "West Lake · Sunset", "西湖・黄昏", "서호 · 황혼", "Westsee · Sonnenuntergang", "Lac de l'Ouest · Coucher", "Lago Oeste · Atardecer", "Сиху · Закат"],
  "顺丰速运": ["順豐速運", "SF Express", "SF Express", "SF 익스프레스", "SF Express", "SF Express", "SF Express", "SF Express"],
  "顺丰": ["順豐", "SF", "SF", "SF", "SF", "SF", "SF", "SF"],
  "中通快递": ["中通快遞", "ZTO Express", "ZTO Express", "ZTO 택배", "ZTO Express", "ZTO Express", "ZTO Express", "ZTO Express"],
  "中通": ["中通", "ZTO", "ZTO", "ZTO", "ZTO", "ZTO", "ZTO", "ZTO"],
  "圆通速递": ["圓通速遞", "YTO Express", "YTO Express", "YTO 택배", "YTO Express", "YTO Express", "YTO Express", "YTO Express"],
  "圆通": ["圓通", "YTO", "YTO", "YTO", "YTO", "YTO", "YTO", "YTO"],
  "申通快递": ["申通快遞", "STO Express", "STO Express", "STO 택배", "STO Express", "STO Express", "STO Express", "STO Express"],
  "申通": ["申通", "STO", "STO", "STO", "STO", "STO", "STO", "STO"],
  "韵达快递": ["韻達快遞", "Yunda Express", "Yunda Express", "윈다 택배", "Yunda Express", "Yunda Express", "Yunda Express", "Yunda Express"],
  "韵达": ["韻達", "Yunda", "Yunda", "윈다", "Yunda", "Yunda", "Yunda", "Yunda"],
  "京东物流": ["京東物流", "JD Logistics", "JD 物流", "JD 물류", "JD Logistics", "JD Logistics", "JD Logistics", "JD Logistics"],
  "京东": ["京東", "JD", "JD", "JD", "JD", "JD", "JD", "JD"],
  "极兔速递": ["極兔速遞", "J&T Express", "J&T Express", "J&T 택배", "J&T Express", "J&T Express", "J&T Express", "J&T Express"],
  "极兔": ["極兔", "J&T", "J&T", "J&T", "J&T", "J&T", "J&T", "J&T"],
  "中国邮政": ["中國郵政", "China Post", "中国郵政", "중국 우정", "China Post", "China Post", "China Post", "Почта Китая"],
  "邮政": ["郵政", "Post", "郵政", "우정", "Post", "Poste", "Correo", "Почта"],
  "德邦快递": ["德邦快遞", "Deppon Express", "Deppon Express", "더방 택배", "Deppon Express", "Deppon Express", "Deppon Express", "Deppon Express"],
  "德邦": ["德邦", "Deppon", "Deppon", "더방", "Deppon", "Deppon", "Deppon", "Deppon"],
  "菜鸟速递": ["菜鳥速遞", "Cainiao", "Cainiao", "차이냐오", "Cainiao", "Cainiao", "Cainiao", "Cainiao"],
  "菜鸟": ["菜鳥", "Cainiao", "Cainiao", "차이냐오", "Cainiao", "Cainiao", "Cainiao", "Cainiao"],
  "百世快递": ["百世快遞", "Best Express", "Best Express", "베스트 택배", "Best Express", "Best Express", "Best Express", "Best Express"],
  "百世": ["百世", "Best", "Best", "베스트", "Best", "Best", "Best", "Best"],
  "天天快递": ["天天快遞", "TTK Express", "TTK Express", "TTK 택배", "TTK Express", "TTK Express", "TTK Express", "TTK Express"],
  "天天": ["天天", "TTK", "TTK", "TTK", "TTK", "TTK", "TTK", "TTK"],
  "宅急送": ["宅急送", "ZJS Express", "ZJS Express", "ZJS 택배", "ZJS Express", "ZJS Express", "ZJS Express", "ZJS Express"],
  "宅急": ["宅急", "ZJS", "ZJS", "ZJS", "ZJS", "ZJS", "ZJS", "ZJS"],
  "DHL 国际": ["DHL 國際", "DHL Express", "DHL 国際", "DHL 국제", "DHL Express", "DHL Express", "DHL Express", "DHL Express"],
  "UPS 国际": ["UPS 國際", "UPS Express", "UPS 国際", "UPS 국제", "UPS Express", "UPS Express", "UPS Express", "UPS Express"],
  "机械键盘（示例）": ["機械鍵盤（範例）", "Mechanical Keyboard (Sample)", "メカニカルキーボード（例）", "기계식 키보드 (예시)", "Mechanische Tastatur (Bsp.)", "Clavier mécanique (Exemple)", "Teclado mecánico (Ejemplo)", "Механическая клавиатура (пример)"],
  "桌面支架（示例）": ["桌面支架（範例）", "Desk Stand (Sample)", "デスクスタンド（例）", "데스크 스탠드 (예시)", "Tischständer (Bsp.)", "Support bureau (Exemple)", "Soporte escritorio (Ejemplo)", "Подставка на стол (пример)"],
  "快件已到达所在营业点，快递员正在派送中": ["快件已到達所在營業點，快遞員正在派送中", "Arrived at local hub, out for delivery", "最寄り営業所に到着、配達中です", "지역 영업소 도착, 배송 중입니다", "Im lokalen Depot, in Zustellung", "Arrivé au dépôt, en cours de livraison", "En reparto desde la oficina local", "Прибыло в отделение, курьер в пути"],
  "快件已发往同城分拣中心": ["快件已發往同城分揀中心", "Dispatched to local sorting center", "市内仕分けセンターへ発送済み", "시내 분류 센터로 발송됨", "An lokales Sortierzentrum gesendet", "Expédié au centre de tri local", "Enviado al centro de clasificación", "Отправлено в городской сортировочный центр"],
  "快件已从区域分拨中心发车": ["快件已從區域分撥中心發車", "Departed regional distribution hub", "地域配送センターを出発", "지역 물류 센터 출발", "Regionales Verteilzentrum verlassen", "Parti du centre régional", "Salió del centro regional", "Отправлено из регионального центра"],
  "仓库已完成出库打包": ["倉庫已完成出庫打包", "Packed and shipped from warehouse", "倉庫で梱包・出荷完了", "창고 출고 포장 완료", "Im Lager verpackt und versandt", "Emballé et expédié de l'entrepôt", "Empaquetado y enviado", "Упаковано и отгружено со склада"],
  "顺丰速运已收取快件": ["順豐速運已收取快件", "Picked up by SF Express", "SF Express が集荷済み", "SF 익스프레스 집하 완료", "Von SF Express abgeholt", "Pris en charge par SF Express", "Recogido por SF Express", "Принято курьером SF Express"],
  "元旦": ["元旦", "New Year", "元日", "신정", "Neujahr", "Jour de l'an", "Año Nuevo", "Новый год"],
  "春节": ["春節", "Spring Festival", "春節", "춘절", "Frühlingsfest", "Nouvel An chinois", "Año Nuevo Chino", "Китайский НГ"],
  "除夕": ["除夕", "Lunar Eve", "大晦日", "섣달그믐", "Neujahrsabend", "Réveillon lunaire", "Víspera lunar", "Канун НГ"],
  "元宵": ["元宵", "Lantern Day", "元宵節", "정월대보름", "Laternenfest", "Fête des lanternes", "Linternas", "Праздник фонарей"],
  "清明": ["清明", "Qingming", "清明", "청명", "Qingming", "Qingming", "Qingming", "Цинмин"],
  "清明节": ["清明節", "Qingming Day", "清明節", "청명절", "Qingming-Fest", "Qingming", "Qingming", "Цинмин"],
  "劳动节": ["勞動節", "Labor Day", "メーデー", "노동절", "Tag der Arbeit", "Fête du Travail", "Día del Trabajo", "День труда"],
  "端午": ["端午", "Dragon Boat", "端午", "단오", "Drachenboot", "Bateaux-dragons", "Barco Dragón", "Дуаньу"],
  "端午节": ["端午節", "Dragon Boat Day", "端午節", "단오절", "Drachenbootfest", "Bateaux-dragons", "Barco Dragón", "Дуаньу"],
  "七夕": ["七夕", "Qixi", "七夕", "칠석", "Qixi", "Qixi", "Qixi", "Циси"],
  "中秋": ["中秋", "Mid-Autumn", "中秋", "추석", "Mondfest", "Mi-Automne", "Medio Otoño", "Середина осени"],
  "中秋节": ["中秋節", "Mid-Autumn Day", "中秋節", "추석", "Mondfest", "Mi-Automne", "Medio Otoño", "Середина осени"],
  "国庆节": ["國慶節", "National Day", "国慶節", "국경절", "Nationalfeiertag", "Fête nationale", "Día Nacional", "День образования КНР"],
  "重阳": ["重陽", "Chongyang", "重陽", "중양절", "Chongyang", "Chongyang", "Chongyang", "Чунъян"],
  "冬至": ["冬至", "Winter Solstice", "冬至", "동지", "Wintersonnenwende", "Solstice d'hiver", "Solsticio", "Зимнее солнцестояние"],
  "腊八": ["臘八", "Laba Day", "臘八", "납팔절", "Laba", "Laba", "Laba", "Лаба"],
  "宜专注攻克难点": ["宜專注攻克難點", "Focus on tough tasks", "難題への集中が吉", "어려운 과제 집중 길", "Schwieriges anpacken", "Cibler les défis", "Enfocar retos", "Решать сложные задачи"],
  "宜主动协作沟通": ["宜主動協作溝通", "Collaborate proactively", "積極的な連携が吉", "적극적 협업 길", "Aktiv zusammenarbeiten", "Collaborer activement", "Colaborar", "Активно общаться"],
  "宜午后小憩补能": ["宜午後小憩補能", "Take an afternoon nap", "午後の小休止が吉", "오후 휴식 길", "Mittagspause einlegen", "Courte sieste", "Siesta breve", "Короткий отдых днём"],
  "宜复盘阶段成果": ["宜複盤階段成果", "Review recent progress", "成果の振り返りが吉", "성과 점검 길", "Fortschritt prüfen", "Faire le bilan", "Revisar avances", "Подвести итоги"],
  "宜整理待办清单": ["宜整理待辦清單", "Organize to-do list", "タスク整理が吉", "할 일 정리 길", "Aufgaben sortieren", "Trier les tâches", "Ordenar tareas", "Разобрать список дел"],
  "宜轻装出行散步": ["宜輕裝出行散步", "Go for a light walk", "軽い散歩が吉", "가벼운 산책 길", "Spaziergang machen", "Petite promenade", "Paseo ligero", "Лёгкая прогулка"],
  "忌冲动非理性消费": ["忌衝動非理性消費", "Avoid impulse buying", "衝動買いは凶", "충동 소비 주의", "Keine Impulskäufe", "Éviter achats impulsifs", "Evitar compras impulsivas", "Без импульсивных трат"],
  "忌同时开启过多任务": ["忌同時開啟過多任務", "Avoid multitasking", "同時進行しすぎ注意", "멀티태스킹 과다 주의", "Nicht zu viel zugleich", "Éviter le multitâche", "No abarcar demasiado", "Не распыляться"],
  "忌情绪化下决定": ["忌情緒化下決定", "Avoid emotional choices", "感情的な判断は凶", "감정적 결정 주의", "Nicht emotional entscheiden", "Décisions à froid", "No decidir por impulso", "Без решений сгоряча"],
  "忌拖延重要事项": ["忌拖延重要事項", "Avoid procrastination", "重要案件の先延ばし注意", "중요 일정 미루기 주의", "Wichtiges nicht aufschieben", "Ne pas procrastiner", "No postergar", "Не откладывать важное"],
  "忌熬夜过度透支": ["忌熬夜過度透支", "Avoid staying up late", "夜更かし注意", "밤샘 과로 주의", "Nicht zu lange aufbleiben", "Éviter de veiller tard", "No trasnochar", "Не засиживаться допоздна"],
  "忌纠结细枝末节": ["忌糾結細枝末節", "Avoid overthinking details", "細部へのこだわりすぎ注意", "사소한 집착 주의", "Nicht im Detail verlieren", "Ne pas pinailler", "No obsesionarse", "Не зацикливаться на мелочах"],
  "专注当下要事，避免精力分散": ["專注當下要事，避免精力分散", "Stay focused on priorities today", "目の前の重要事項に集中しましょう", "중요한 일에 집중하세요", "Auf Prioritäten konzentrieren", "Restez concentré sur l'essentiel", "Concéntrate en lo importante", "Сфокусируйтесь на главном"],
  "人际顺畅，主动沟通易获助力": ["人際順暢，主動溝通易獲助力", "Smooth communication brings support", "積極的な対話で助けが得られます", "적극적인 소통이 도움이 됩니다", "Offene Kommunikation hilft weiter", "La communication ouvre des portes", "Comunicar te traerá apoyo", "Общение принесёт поддержку"],
  "保持松弛感，好消息在路上": ["保持鬆弛感，好消息在路上", "Stay relaxed, good news is coming", "リラックスして過ごせば朗報あり", "여유를 가지면 좋은 소식이 옵니다", "Bleib entspannt, gute News nahen", "Restez zen, de bonnes nouvelles arrivent", "Mantén la calma, llegan buenas noticias", "Спокойствие — скоро хорошие новости"],
  "思路清晰，适合推进关键计划": ["思路清晰，適合推進關鍵計畫", "Clear mind for advancing key plans", "思考が冴え、重要計画の推進に最適", "명확한 사고로 핵심 계획 추진에 적합", "Klarer Kopf für wichtige Pläne", "Esprit clair pour vos projets clés", "Mente clara para planes clave", "Ясный ум для важных планов"],
  "灵感充沛，适合复盘与创意输出": ["靈感充沛，適合複盤與創意輸出", "Full of ideas for creative work", "閃きが豊かで創造的な作業に最適", "영감이 풍부해 창의적 작업에 적합", "Voller Ideen für kreative Aufgaben", "Inspiration idéale pour créer", "Mucha inspiración para crear", "Много идей для творчества"],
  "稳扎稳打，细节决定今日成效": ["穩紮穩打，細節決定今日成效", "Steady progress and details pay off", "着実な積み重ねと細部が鍵になります", "꾸준함과 디테일이 성과를 만듭니다", "Sorgfalt und Ruhe bringen Erfolg", "La régularité paie aujourd'hui", "Paso firme y atención al detalle", "Уверенность и внимание к деталям"],
  "工作与学习状态在线，处理核心任务时思路清晰，适合集中精力完成高优先级事项。": ["工作與學習狀態線上，處理核心任務時思路清晰，適合集中精力完成高優先級事項。", "Sharp focus for work and study—ideal for tackling high-priority tasks.", "仕事や学習の集中力が高く、優先度の高い課題に最適です。", "업무와 학습 집중력이 높아 핵심 과제를 처리하기 좋습니다.", "Konzentriert bei Arbeit und Studium – ideal für Top-Prioritäten.", "Esprit vif au travail et aux études, idéal pour vos priorités.", "Gran enfoque para trabajo y estudio, ideal para tareas prioritarias.", "Отличная концентрация для важных рабочих и учебных задач."],
  "情感与人际互动温和顺畅，多一份耐心倾听与真诚表达，更容易拉近彼此距离。": ["情感與人際互動溫和順暢，多一份耐心傾聽與真誠表達，更容易拉近彼此距離。", "Warm and smooth interactions—patient listening deepens connections.", "人間関係が穏やかで良好。丁寧な傾聴で距離が縮まります。", "대인 관계가 원만하며 진심 어린 경청이 거리를 좁혀줍니다.", "Harmonische Begegnungen – aufmerksames Zuhören stärkt Bindungen.", "Échanges fluides et chaleureux ; l'écoute renforce les liens.", "Interacciones fluidas y cálidas; escuchar acerca posturas.", "Тёплое общение; внимательность укрепит отношения."],
  "财务收支总体平稳，日常消费保持理性规划，避免因一时兴起产生不必要支出。": ["財務收支總體平穩，日常消費保持理性規劃，避免因一時興起產生不必要支出。", "Finances stay steady—plan daily spending and avoid impulse purchases.", "収支は安定。計画的な支出を心がけ衝動買いを控えましょう。", "재정은 안정적입니다. 계획적으로 소비하고 충동구매를 피하세요.", "Finanzen bleiben stabil – bewusst planen und Impulskäufe meiden.", "Finances stables : restez raisonnable et évitez les achats impulsifs.", "Finanzas estables; planifica tus gastos y evita impulsos.", "Финансы стабильны — планируйте траты без импульсивных покупок."],
  // Hover tooltips, Bluetooth/Battery, DailyFeed samples, Weather conditions & backend status
  "开通可扩展更多列": ["開通可擴充更多欄", "Unlock more columns with Pro", "Pro でさらに列を拡張", "Pro로 더 많은 열 확장", "Mit Pro mehr Spalten freischalten", "Plus de colonnes avec Pro", "Más columnas con Pro", "Больше колонок с Pro"],
  "蓝牙设备": ["藍牙裝置", "Bluetooth Device", "Bluetooth 機器", "블루투스 기기", "Bluetooth-Gerät", "Appareil Bluetooth", "Dispositivo Bluetooth", "Устройство Bluetooth"],
  "开盖或摘戴一次同步电量": ["開蓋或摘戴一次同步電量", "Open case or wear once to sync battery", "ケース開閉または装着で残量同期", "케이스를 열거나 착용해 배터리 동기화", "Case öffnen zum Akku-Sync", "Ouvrir le boîtier pour synchroniser", "Abre el estuche para sincronizar", "Откройте кейс для синхр. заряда"],
  "BLE 设备": ["BLE 裝置", "BLE Device", "BLE 機器", "BLE 기기", "BLE-Gerät", "Appareil BLE", "Dispositivo BLE", "Устройство BLE"],
  "BLE 已连接": ["BLE 已連線", "BLE Connected", "BLE 接続済み", "BLE 연결됨", "BLE verbunden", "BLE connecté", "BLE conectado", "BLE подключено"],
  "无线蓝牙耳机": ["無線藍牙耳機", "Wireless Earbuds", "ワイヤレスイヤホン", "무선 블루투스 이어폰", "Kabellose Ohrhörer", "Écouteurs sans fil", "Auriculares inalámbricos", "Беспроводные наушники"],
  "2.4G 接收器": ["2.4G 接收器", "2.4G Receiver", "2.4G レシーバー", "2.4G 수신기", "2,4G-Empfänger", "Récepteur 2,4G", "Receptor 2.4G", "Приёмник 2.4G"],
  "小米无线耳机": ["小米無線耳機", "Xiaomi Earbuds", "Xiaomi ワイヤレスイヤホン", "샤오미 무선 이어폰", "Xiaomi-Ohrhörer", "Écouteurs Xiaomi", "Auriculares Xiaomi", "Наушники Xiaomi"],
  "华为 / 荣耀耳机": ["華為 / 榮耀耳機", "Huawei / Honor Earbuds", "Huawei / Honor イヤホン", "화웨이 / 아너 이어폰", "Huawei-/Honor-Ohrhörer", "Écouteurs Huawei / Honor", "Auriculares Huawei / Honor", "Наушники Huawei / Honor"],
  "OPPO / 一加耳机": ["OPPO / 一加耳機", "OPPO / OnePlus Earbuds", "OPPO / OnePlus イヤホン", "OPPO / 원플러스 이어폰", "OPPO-/OnePlus-Ohrhörer", "Écouteurs OPPO / OnePlus", "Auriculares OPPO / OnePlus", "Наушники OPPO / OnePlus"],
  "vivo / 魅族耳机": ["vivo / 魅族耳機", "vivo / Meizu Earbuds", "vivo / Meizu イヤホン", "vivo / 메이주 이어폰", "vivo-/Meizu-Ohrhörer", "Écouteurs vivo / Meizu", "Auriculares vivo / Meizu", "Наушники vivo / Meizu"],
  "AirPods (第 2 代)": ["AirPods (第 2 代)", "AirPods (2nd Gen)", "AirPods (第2世代)", "AirPods (2세대)", "AirPods (2. Gen.)", "AirPods (2e gén.)", "AirPods (2.ª gen.)", "AirPods (2-го пок.)"],
  "AirPods (第 3 代)": ["AirPods (第 3 代)", "AirPods (3rd Gen)", "AirPods (第3世代)", "AirPods (3세대)", "AirPods (3. Gen.)", "AirPods (3e gén.)", "AirPods (3.ª gen.)", "AirPods (3-го пок.)"],
  "AI 端侧轻量化模型成为桌面效率工具新趋势": ["AI 端側輕量化模型成為桌面效率工具新趨勢", "Lightweight on-device AI models trend in desktop tools", "軽量オンデバイス AI がデスクトップ効率化の新潮流に", "경량 온디바이스 AI가 데스크톱 생산성 트렌드로 부상", "Leichtgewichtige lokale KI-Modelle im Desktop-Trend", "L'IA légère locale s'impose dans les outils bureau", "La IA ligera local marca tendencia en herramientas de escritorio", "Лёгкие локальные ИИ-модели в тренде настольных утилит"],
  "一分钟看懂本周科技圈高能新动态": ["一分鐘看懂本週科技圈高能新動態", "This week's top tech highlights in 60 seconds", "今週のテック注目ニュースを1分でチェック", "이번 주 주요 테크 소식 1분 요약", "Tech-Highlights der Woche in einer Minute", "L'essentiel de la tech de la semaine en 1 min", "Resumen tech de la semana en un minuto", "Главные новости технологий недели за минуту"],
  "冬季健康作息与科学补水指南": ["冬季健康作息與科學補水指南", "Healthy winter routine & hydration guide", "冬の健康的な生活リズムと水分補給ガイド", "겨울철 건강한 생활 습관과 수분 섭취 가이드", "Gesunder Winteralltag & richtiges Trinken", "Routine hivernale saine et hydratation", "Rutina saludable de invierno e hidratación", "Здоровый зимний режим и питьевой баланс"],
  "历史上的今天：人类探索科技与文明的重要里程碑": ["歷史上的今天：人類探索科技與文明的重要里程碑", "On this day: milestones in science and civilization", "今日は何の日：科学と文明の重要なマイルストーン", "오늘의 역사: 과학과 문명의 주요 이정표", "Heute vor Jahren: Meilensteine der Wissenschaft", "Ce jour dans l'histoire : jalons scientifiques", "Tal día como hoy: hitos de ciencia y civilización", "Этот день в истории: вехи науки и цивилизации"],
  "开源生态持续活跃，跨平台框架迎来新版本": ["開源生態持續活躍，跨平台框架迎來新版本", "Open-source ecosystem thrives with new cross-platform releases", "オープンソースが活況、クロスプラットフォーム新版続々", "오픈소스 생태계 활기, 크로스플랫폼 프레임워크 새 버전 출시", "Open-Source boomt: Neue Cross-Platform-Releases", "L'open source s'anime avec de nouveaux frameworks", "El código abierto avanza con nuevos frameworks", "Рост open-source и релизы кроссплатформенных фреймворков"],
  "有哪些提升 Windows 桌面专注力的小技巧？": ["有哪些提升 Windows 桌面專注力的小技巧？", "Top tips for boosting focus on Windows desktop", "Windows デスクトップで集中力を高めるコツは？", "Windows 데스크톱 집중력을 높이는 팁은?", "Tipps für mehr Fokus auf dem Windows-Desktop", "Astuces pour rester concentré sur Windows", "¿Consejos para mejorar el enfoque en Windows?", "Советы по концентрации на рабочем столе Windows"],
  "极简桌面搭建：把高频工具放进右侧负一屏": ["極簡桌面搭建：把高頻工具放進右側負一屏", "Minimal desktop setup: put frequent tools in your right sidebar", "ミニマルデスクトップ：よく使うツールを右サイドバーへ", "미니멀 데스크톱: 자주 쓰는 도구를 오른쪽 사이드바에", "Minimal-Desktop: Häufige Tools in die Seitenleiste", "Bureau minimaliste : outils clés dans la barre latérale", "Escritorio minimalista: herramientas en la barra lateral", "Минимализм: частые утилиты в боковой панели"],
  "桌面端性能与低内存优化实战盘点": ["桌面端效能與低記憶體最佳化實戰盤點", "Practical guide to desktop performance & low-RAM tuning", "デスクトップアプリの省メモリ・高速化実践まとめ", "데스크톱 성능 및 저메모리 최적화 실전 정리", "Praxisguide: Desktop-Performance & wenig RAM", "Optimiser performances et mémoire sur desktop", "Guía práctica de rendimiento y bajo consumo de RAM", "Практика оптимизации скорости и памяти на десктопе"],
  "轻量原生架构为什么越来越受桌面软件欢迎？": ["輕量原生架構為什麼越來越受桌面軟體歡迎？", "Why lightweight native architectures are winning on desktop", "軽量ネイティブ設計がデスクトップで支持される理由", "경량 네이티브 아키텍처가 데스크톱에서 인기인 이유", "Warum leichtgewichtige native Desktop-Apps gewinnen", "Pourquoi les architectures natives légères séduisent", "¿Por qué triunfan las apps nativas ligeras?", "Почему лёгкие нативные приложения снова в тренде"],
  "晴间多云": ["晴間多雲", "Partly Cloudy", "晴れ時々曇り", "구름 조금", "Heiter bis wolkig", "Partiellement nuageux", "Parcialmente nublado", "Переменная облачность"],
  "局部多云": ["局部多雲", "Partly Cloudy", "所により曇り", "일부 흐림", "Teilweise bewölkt", "Éclaircies", "Parcialmente nublado", "Местами облачно"],
  "少云": ["少雲", "Few Clouds", "薄曇り", "구름 적음", "Leicht bewölkt", "Peu nuageux", "Poco nuboso", "Малооблачно"],
  "强雷阵雨": ["強雷陣雨", "Heavy Thunderstorm", "激しい雷雨", "강한 뇌우", "Schweres Gewitter", "Orage violent", "Tormenta fuerte", "Сильная гроза"],
  "雨夹雪": ["雨夾雪", "Sleet", "みぞれ", "진눈깨비", "Schneeregen", "Pluie et neige", "Aguanieve", "Мокрый снег"],
  "阵雨": ["陣雨", "Showers", "にわか雨", "소나기", "Schauer", "Averses", "Chubascos", "Ливень"],
  "强阵雨": ["強陣雨", "Heavy Showers", "強いにわか雨", "강한 소나기", "Starke Schauer", "Fortes averses", "Chubascos fuertes", "Сильный ливень"],
  "暴雨": ["暴雨", "Storm Rain", "豪雨", "폭우", "Starkregen", "Pluie torrentielle", "Lluvia torrencial", "Проливной дождь"],
  "大暴雨": ["大暴雨", "Heavy Downpour", "激しい豪雨", "호우", "Heftiger Starkregen", "Déluge", "Diluvio", "Сильнейший ливень"],
  "特大暴雨": ["特大暴雨", "Extreme Rain", "猛烈な雨", "극심한 호우", "Extremregen", "Pluie extrême", "Lluvia extrema", "Экстремальный ливень"],
  "毛毛雨": ["毛毛雨", "Drizzle", "霧雨", "이슬비", "Nieselregen", "Bruine", "Llovizna", "Морось"],
  "冻雨": ["凍雨", "Freezing Rain", "凍雨", "어는 비", "Eisregen", "Pluie verglaçante", "Lluvia helada", "Ледяной дождь"],
  "小到中雨": ["小到中雨", "Light to Moderate Rain", "弱〜並の雨", "약한~보통 비", "Leichter bis mäßiger Regen", "Pluie faible à modérée", "Lluvia débil a moderada", "Небольшой/умеренный дождь"],
  "中到大雨": ["中到大雨", "Moderate to Heavy Rain", "並〜強い雨", "보통~강한 비", "Mäßiger bis starker Regen", "Pluie modérée à forte", "Lluvia moderada a fuerte", "Умеренный/сильный дождь"],
  "大到暴雨": ["大到暴雨", "Heavy to Storm Rain", "強い雨〜豪雨", "강한 비~폭우", "Starker Regen bis Starkregen", "Pluie forte à torrentielle", "Lluvia fuerte a torrencial", "Сильный/проливной дождь"],
  "暴雪": ["暴雪", "Blizzard", "大雪・吹雪", "폭설", "Schneesturm", "Blizzard", "Ventisca", "Метель"],
  "阵雪": ["陣雪", "Snow Showers", "にわか雪", "소낙눈", "Schneeschauer", "Averses de neige", "Chubascos de nieve", "Снежный заряд"],
  "浓雾": ["濃霧", "Dense Fog", "濃霧", "짙은 안개", "Dichter Nebel", "Brouillard épais", "Niebla densa", "Густой туман"],
  "雾霾": ["霧霾", "Smog / Haze", "霧・煙霧", "스모그", "Smog / Dunst", "Brouillard pollué", "Bruma / Smog", "Смог / дымка"],
  "浮尘": ["浮塵", "Dust", "黄砂・浮塵", "황사", "Staub", "Poussière", "Polvo en suspensión", "Пыль"],
  "扬沙": ["揚沙", "Blowing Sand", "砂塵", "모래바람", "Sandwehen", "Sable soufflé", "Arena en suspensión", "Пыльная позёмка"],
  "沙尘暴": ["沙塵暴", "Sandstorm", "砂嵐", "모래폭풍", "Sandsturm", "Tempête de sable", "Tormenta de arena", "Песчаная буря"],
  "截图已取消或画面无法读取": ["截圖已取消或畫面無法讀取", "Capture cancelled or screen unavailable", "キャプチャ取消または取得失敗", "캡처 취소됨 또는 화면 읽기 실패", "Aufnahme abgebrochen", "Capture annulée ou écran illisible", "Captura cancelada o sin señal", "Снимок отменён или экран недоступен"],
  "截图已复制到剪贴板": ["截圖已複製到剪貼簿", "Screenshot copied to clipboard", "クリップボードにコピーしました", "클립보드에 복사됨", "In Zwischenablage kopiert", "Copié dans le presse-papiers", "Copiado al portapapeles", "Скопировано в буфер обмена"],
  "截图已保存并复制到剪贴板": ["截圖已儲存並複製到剪貼簿", "Screenshot saved & copied", "保存してコピーしました", "저장 및 클립보드 복사 완료", "Gespeichert & kopiert", "Enregistré et copié", "Guardado y copiado", "Сохранено и скопировано"],
  "截图已保存": ["截圖已儲存", "Screenshot saved", "保存しました", "스크린샷 저장됨", "Screenshot gespeichert", "Capture enregistrée", "Captura guardada", "Снимок сохранён"],
  "图片保存失败": ["圖片儲存失敗", "Failed to save image", "画像の保存に失敗しました", "이미지 저장 실패", "Bild konnte nicht gespeichert werden", "Échec de l'enregistrement", "Error al guardar imagen", "Ошибка сохранения"],
  "已取消滚动截屏": ["已取消捲動截圖", "Scroll capture cancelled", "スクロール撮影を取消しました", "스크롤 캡처 취소됨", "Scroll-Aufnahme abgebrochen", "Capture défilante annulée", "Captura larga cancelada", "Длинный снимок отменён"],
  "未采集到滚动帧": ["未擷取到捲動幀", "No scroll frames captured", "フレームを取得できませんでした", "캡처된 프레임 없음", "Keine Scroll-Bilder erfasst", "Aucune image capturée", "Sin fotogramas capturados", "Кадры не захвачены"],
  "未检测到滚动，已截取并复制到剪贴板": ["未偵測到捲動，已擷取並複製到剪貼簿", "No scroll detected; captured & copied", "スクロール未検出・現在範囲をコピー", "스크롤 미감지 · 현재 영역 복사됨", "Kein Scrollen; Bereich kopiert", "Pas de défilement ; zone copiée", "Sin desplazamiento; copiado", "Прокрутка не найдена; скопировано"],
  "未检测到滚动，已截取当前选区": ["未偵測到捲動，已擷取目前選區", "No scroll detected; captured region", "スクロール未検出・現在範囲を保存", "스크롤 미감지 · 현재 영역 저장됨", "Kein Scrollen; Bereich gespeichert", "Pas de défilement ; zone capturée", "Sin desplazamiento; capturado", "Прокрутка не найдена; сохранено"],
  "长图已拼接并复制到剪贴板": ["長圖已拼接並複製到剪貼簿", "Long screenshot stitched & copied", "長画像を結合しコピーしました", "긴 이미지 병합 및 복사 완료", "Langes Bild erstellt & kopiert", "Image longue assemblée et copiée", "Captura larga unida y copiada", "Длинный снимок склеен и скопирован"],
  "长图已拼接完成": ["長圖已拼接完成", "Long screenshot stitched", "長画像の結合が完了しました", "긴 이미지 병합 완료", "Langes Bild erstellt", "Image longue assemblée", "Captura larga completada", "Длинный снимок готов"],
  "长图保存失败": ["長圖儲存失敗", "Failed to save long screenshot", "長画像の保存に失敗しました", "긴 이미지 저장 실패", "Speichern fehlgeschlagen", "Échec de sauvegarde", "Error al guardar", "Ошибка сохранения"],
  "已取消录屏": ["已取消錄影", "Recording cancelled", "録画をキャンセルしました", "녹화 취소됨", "Aufnahme abgebrochen", "Enregistrement annulé", "Grabación cancelada", "Запись отменена"],
  "GIF 编码失败": ["GIF 編碼失敗", "GIF encoding failed", "GIF エンコードに失敗しました", "GIF 인코딩 실패", "GIF-Kodierung fehlgeschlagen", "Échec encodage GIF", "Error al codificar GIF", "Ошибка кодирования GIF"],
  "已固定到桌面，可拖动 / 置顶 / 关闭": ["已釘選到桌面，可拖動 / 置頂 / 關閉", "Pinned to desktop · Drag / Top / Close", "デスクトップに固定しました", "바탕화면에 고정됨", "Am Desktop angeheftet", "Épinglé sur le bureau", "Fijado al escritorio", "Закреплено на рабочем столе"],
  "请先完成一次截图": ["請先完成一次截圖", "Take a screenshot first", "先にスクリーンショットを撮影してください", "먼저 스크린샷을 찍어주세요", "Zuerst einen Screenshot machen", "Faites d'abord une capture", "Haz una captura primero", "Сначала сделайте снимок"],
  "局域网快传已就绪": ["區域網路快傳已就緒", "LAN File Drop ready", "LAN ファイル転送の準備完了", "LAN 파일 전송 준비됨", "LAN-Transfer bereit", "Transfert LAN prêt", "Envío LAN listo", "Передача по LAN готова"],
  "已关闭局域网快传": ["已關閉區域網路快傳", "LAN File Drop stopped", "LAN ファイル転送を停止しました", "LAN 파일 전송 중지됨", "LAN-Transfer gestoppt", "Transfert LAN arrêté", "Envío LAN detenido", "Передача по LAN остановлена"],
  "浏览器直传": ["瀏覽器直傳", "Browser Upload", "ブラウザ送信", "브라우저 전송", "Browser-Upload", "Envoi navigateur", "Envío navegador", "Через браузер"],
  "已激活 Pro 专业版": ["已啟用 Pro 專業版", "Pro Activated", "Pro 認証済み", "Pro 활성화됨", "Pro aktiviert", "Pro activé", "Pro activado", "Pro активирован"],
  "已激活（Pro 专业版）": ["已啟用（Pro 專業版）", "Activated (Pro)", "認証済み（Pro）", "활성화됨 (Pro)", "Aktiviert (Pro)", "Activé (Pro)", "Activado (Pro)", "Активировано (Pro)"],
  "未激活（免费版）": ["未啟用（免費版）", "Not Activated (Free)", "未認証（無料版）", "미활성화 (무료)", "Nicht aktiviert (Gratis)", "Non activé (Gratuit)", "No activado (Gratis)", "Не активировано (Бесплатно)"],
  "待办时间已到": ["待辦時間已到", "Reminder is due now", "リマインダーの時刻になりました", "할 일 시간이 되었습니다", "Erinnerung ist fällig", "Rappel arrivé à échéance", "Recordatorio vencido", "Время напоминания настало"],
};

// ---------- Dynamic Regex Pattern Translators ----------
// Each pattern returns translated string for (match, langIndex 0..7, langCode)
const PATTERNS = [
  // "设置 · v1.0.1"
  [
    /^设置\s*·\s*(v[\d.]+.*)$/,
    (m, i) => {
      const lbl = ["設定", "Settings", "設定", "설정", "Einstellungen", "Paramètres", "Ajustes", "Настройки"][i];
      return `${lbl} · ${m[1]}`;
    },
  ],
  // "当前已是最新版本 v1.0.1"
  [
    /^当前已是最新版本\s+(v[\d.]+.*)$/,
    (m, i) => [
      `目前已是最新版本 ${m[1]}`,
      `Up to date (${m[1]})`,
      `最新バージョンです (${m[1]})`,
      `최신 버전입니다 (${m[1]})`,
      `Auf dem neuesten Stand (${m[1]})`,
      `À jour (${m[1]})`,
      `Actualizado (${m[1]})`,
      `Актуальная версия (${m[1]})`,
    ][i],
  ],
  // "当前 v1.0.1"
  [
    /^当前\s+(v[\d.]+.*)$/,
    (m, i) => [
      `目前 ${m[1]}`,
      `Current ${m[1]}`,
      `現在 ${m[1]}`,
      `현재 ${m[1]}`,
      `Aktuell ${m[1]}`,
      `Actuelle ${m[1]}`,
      `Actual ${m[1]}`,
      `Текущая ${m[1]}`,
    ][i],
  ],
  // "2 列"
  [
    /^(\d+)\s*列$/,
    (m, i) => [
      `${m[1]} 欄`,
      `${m[1]} cols`,
      `${m[1]} 列`,
      `${m[1]}열`,
      `${m[1]} Spalten`,
      `${m[1]} col.`,
      `${m[1]} col.`,
      `${m[1]} кол.`,
    ][i],
  ],
  // "0 秒 (立即)"
  [
    /^0\s*秒\s*[（(]立即[）)]$/,
    (_m, i) => [
      "0 秒 (立即)",
      "0s (Instant)",
      "0秒 (即時)",
      "0초 (즉시)",
      "0s (Sofort)",
      "0 s (Immédiat)",
      "0 s (Inmediato)",
      "0 с (Сразу)",
    ][i],
  ],
  // "0.4 秒" / "5 秒" / "2 秒"
  [
    /^(\d+(?:\.\d+)?)\s*秒$/,
    (m, i) => [
      `${m[1]} 秒`,
      `${m[1]}s`,
      `${m[1]}秒`,
      `${m[1]}초`,
      `${m[1]} s`,
      `${m[1]} s`,
      `${m[1]} s`,
      `${m[1]} с`,
    ][i],
  ],
  // "1 小时" / "12 小时" / "1小时"
  [
    /^(\d+)\s*小时$/,
    (m, i) => [
      `${m[1]} 小時`,
      `${m[1]}h`,
      `${m[1]}時間`,
      `${m[1]}시간`,
      `${m[1]} Std.`,
      `${m[1]} h`,
      `${m[1]} h`,
      `${m[1]} ч`,
    ][i],
  ],
  // "1 天" / "1天"
  [
    /^(\d+)\s*天$/,
    (m, i) => [
      `${m[1]} 天`,
      `${m[1]}d`,
      `${m[1]}日`,
      `${m[1]}일`,
      `${m[1]} T.`,
      `${m[1]} j`,
      `${m[1]} d`,
      `${m[1]} д`,
    ][i],
  ],
  // "2 组" / "2组"
  [
    /^(\d+)\s*组$/,
    (m, i) => [
      `${m[1]} 組`,
      `${m[1]} groups`,
      `${m[1]} グループ`,
      `${m[1]}그룹`,
      `${m[1]} Gruppen`,
      `${m[1]} groupes`,
      `${m[1]} grupos`,
      `${m[1]} гр.`,
    ][i],
  ],
  // "25分"
  [
    /^(\d+)\s*分$/,
    (m, i) => [
      `${m[1]}分`,
      `${m[1]}m`,
      `${m[1]}分`,
      `${m[1]}분`,
      `${m[1]} Min.`,
      `${m[1]} min`,
      `${m[1]} min`,
      `${m[1]} мин`,
    ][i],
  ],
  // "4轮"
  [
    /^(\d+)\s*轮$/,
    (m, i) => [
      `${m[1]}輪`,
      `${m[1]} rounds`,
      `${m[1]}回`,
      `${m[1]}라운드`,
      `${m[1]} Runden`,
      `${m[1]} cycles`,
      `${m[1]} rondas`,
      `${m[1]} раунд.`,
    ][i],
  ],
  // "专注 1/4"
  [
    /^专注\s+(\d+\/\d+)$/,
    (m, i) => [
      `專注 ${m[1]}`,
      `Focus ${m[1]}`,
      `集中 ${m[1]}`,
      `집중 ${m[1]}`,
      `Fokus ${m[1]}`,
      `Focus ${m[1]}`,
      `Enfoque ${m[1]}`,
      `Фокус ${m[1]}`,
    ][i],
  ],
  // "还剩 N 天"
  [
    /^还剩\s*(\d+)\s*天$/,
    (m, i) => [
      `還剩 ${m[1]} 天`,
      `${m[1]}d left`,
      `残り ${m[1]}日`,
      `${m[1]}일 남음`,
      `Noch ${m[1]} T.`,
      `Dans ${m[1]} j`,
      `Faltan ${m[1]} d`,
      `Осталось ${m[1]} д`,
    ][i],
  ],
  // "N小时前" / "N分前" / "N天前"
  [
    /^(\d+)\s*小时前$/,
    (m, i) => [
      `${m[1]}小時前`,
      `${m[1]}h ago`,
      `${m[1]}時間前`,
      `${m[1]}시간 전`,
      `vor ${m[1]} Std.`,
      `il y a ${m[1]} h`,
      `hace ${m[1]} h`,
      `${m[1]} ч назад`,
    ][i],
  ],
  [
    /^(\d+)\s*分前$/,
    (m, i) => [
      `${m[1]}分前`,
      `${m[1]}m ago`,
      `${m[1]}分前`,
      `${m[1]}분 전`,
      `vor ${m[1]} Min.`,
      `il y a ${m[1]} min`,
      `hace ${m[1]} min`,
      `${m[1]} мин назад`,
    ][i],
  ],
  [
    /^(\d+)\s*天前$/,
    (m, i) => [
      `${m[1]}天前`,
      `${m[1]}d ago`,
      `${m[1]}日前`,
      `${m[1]}일 전`,
      `vor ${m[1]} T.`,
      `il y a ${m[1]} j`,
      `hace ${m[1]} d`,
      `${m[1]} д назад`,
    ][i],
  ],
  // "叠放 N · 点击展开"
  [
    /^叠放\s*(\d+)\s*·\s*点击展开$/,
    (m, i) => [
      `疊放 ${m[1]} · 點擊展開`,
      `Stack ${m[1]} · Click to expand`,
      `スタック ${m[1]}・クリックで展開`,
      `스택 ${m[1]} · 클릭하여 펼치기`,
      `Stapel ${m[1]} · Zum Öffnen klicken`,
      `Pile ${m[1]} · Cliquer pour ouvrir`,
      `Pila ${m[1]} · Clic para expandir`,
      `Стопка ${m[1]} · Нажмите`,
    ][i],
  ],
  // "磁盘 C:"
  [
    /^磁盘\s+(.+)$/,
    (m, i) => [
      `磁碟 ${m[1]}`,
      `Disk ${m[1]}`,
      `ディスク ${m[1]}`,
      `디스크 ${m[1]}`,
      `Datenträger ${m[1]}`,
      `Disque ${m[1]}`,
      `Disco ${m[1]}`,
      `Диск ${m[1]}`,
    ][i],
  ],
  // "降水 20%"
  [
    /^降水\s*(\d+%)$/,
    (m, i) => [
      `降水 ${m[1]}`,
      `Rain ${m[1]}`,
      `降水 ${m[1]}`,
      `강수 ${m[1]}`,
      `Regen ${m[1]}`,
      `Pluie ${m[1]}`,
      `Lluvia ${m[1]}`,
      `Осадки ${m[1]}`,
    ][i],
  ],
  // "最高 28° 最低 18°"
  [
    /^最高\s*([^\s]+)\s*最低\s*([^\s]+)$/,
    (m, i) => [
      `最高 ${m[1]} 最低 ${m[2]}`,
      `H:${m[1]} L:${m[2]}`,
      `最高 ${m[1]} 最低 ${m[2]}`,
      `최고 ${m[1]} 최저 ${m[2]}`,
      `H:${m[1]} T:${m[2]}`,
      `Max ${m[1]} Min ${m[2]}`,
      `Máx ${m[1]} Mín ${m[2]}`,
      `Макс ${m[1]} Мин ${m[2]}`,
    ][i],
  ],
  // "N 项待办" / "N 项"
  [
    /^(\d+)\s*项待办$/,
    (m, i) => [
      `${m[1]} 項待辦`,
      `${m[1]} tasks`,
      `${m[1]} 件のタスク`,
      `할 일 ${m[1]}개`,
      `${m[1]} Aufgaben`,
      `${m[1]} tâches`,
      `${m[1]} tareas`,
      `Задач: ${m[1]}`,
    ][i],
  ],
  [
    /^(\d+)\s*项$/,
    (m, i) => [
      `${m[1]} 項`,
      `${m[1]} items`,
      `${m[1]} 件`,
      `${m[1]}개`,
      `${m[1]} Einträge`,
      `${m[1]} élém.`,
      `${m[1]} elem.`,
      `${m[1]} шт.`,
    ][i],
  ],
  // "最近接收（N）"
  [
    /^最近接收[（(](\d+)[）)]$/,
    (m, i) => [
      `最近接收（${m[1]}）`,
      `Recent (${m[1]})`,
      `最近の受信（${m[1]}）`,
      `최근 수신 (${m[1]})`,
      `Kürzlich (${m[1]})`,
      `Récents (${m[1]})`,
      `Recientes (${m[1]})`,
      `Недавние (${m[1]})`,
    ][i],
  ],
  // "强度：极强"
  [
    /^强度[：:]\s*(.+)$/,
    (m, i, lang) => {
      const lbl = ["強度：", "Strength: ", "強度：", "강도: ", "Stärke: ", "Force : ", "Fuerza: ", "Сложность: "][i];
      return lbl + t(m[1], lang);
    },
  ],
  // "综合 88%"
  [
    /^综合\s*(\d+%)$/,
    (m, i) => [
      `綜合 ${m[1]}`,
      `Overall ${m[1]}`,
      `総合 ${m[1]}`,
      `종합 ${m[1]}`,
      `Gesamt ${m[1]}`,
      `Global ${m[1]}`,
      `General ${m[1]}`,
      `Общий ${m[1]}`,
    ][i],
  ],
  // "保存至：..." / "接收目录：..."
  [
    /^(?:保存至|接收目录)[：:]\s*(.+)$/,
    (m, i) => [
      `儲存至：${m[1]}`,
      `Save to: ${m[1]}`,
      `保存先：${m[1]}`,
      `저장 위치: ${m[1]}`,
      `Speichern in: ${m[1]}`,
      `Enregistrer : ${m[1]}`,
      `Guardar en: ${m[1]}`,
      `Папка: ${m[1]}`,
    ][i],
  ],
  // "N 列需开通 Pro 专业版"
  [
    /^(\d+)\s*列.*Pro.*$/,
    (m, i) => [
      `${m[1]} 欄需開通 Pro 專業版`,
      `${m[1]} columns requires Pro`,
      `${m[1]} 列は Pro 版が必要です`,
      `${m[1]}열은 Pro 버전이 필요합니다`,
      `${m[1]} Spalten erfordert Pro`,
      `${m[1]} colonnes nécessite Pro`,
      `${m[1]} columnas requiere Pro`,
      `${m[1]} колонок требует Pro`,
    ][i],
  ],
  // Update download / ready banners
  [
    /^正在下载新版本\s*(v[\d.]+).*$/,
    (m, i) => [
      `正在下載新版本 ${m[1]}…`,
      `Downloading ${m[1]}...`,
      `${m[1]} をダウンロード中...`,
      `${m[1]} 다운로드 중...`,
      `Lade ${m[1]} herunter...`,
      `Téléchargement de ${m[1]}...`,
      `Descargando ${m[1]}...`,
      `Загрузка ${m[1]}...`,
    ][i],
  ],
  [
    /^(v[\d.]+)\s*已下载(?:就绪|完成)$/,
    (m, i) => [
      `${m[1]} 已下載就緒`,
      `${m[1]} ready to install`,
      `${m[1]} インストール準備完了`,
      `${m[1]} 설치 준비 완료`,
      `${m[1]} bereit zur Installation`,
      `${m[1]} prêt à installer`,
      `${m[1]} listo para instalar`,
      `${m[1]} готово к установке`,
    ][i],
  ],
  [
    /^发现\s*(v[\d.]+).*正在自动下载.*$/,
    (m, i) => [
      `發現 ${m[1]}，正在自動下載...`,
      `Found ${m[1]}, downloading...`,
      `${m[1]} を検出、ダウンロード中...`,
      `${m[1]} 발견, 다운로드 중...`,
      `${m[1]} gefunden, wird geladen...`,
      `${m[1]} trouvé, téléchargement...`,
      `${m[1]} encontrado, descargando...`,
      `Найдена ${m[1]}, загрузка...`,
    ][i],
  ],
  // License activation strings
  [
    /^激活后\s*(\d+)\s*天$/,
    (m, i) => [
      `啟用後 ${m[1]} 天`,
      `${m[1]} days after activation`,
      `認証後 ${m[1]} 日間`,
      `인증 후 ${m[1]}일`,
      `${m[1]} Tage ab Aktivierung`,
      `${m[1]} jours après activation`,
      `${m[1]} días tras activar`,
      `${m[1]} дн. после активации`,
    ][i],
  ],
  [
    /^已激活 Pro 专业版(?:[（(](.+)[）)])?，感谢支持！$/,
    (m, i) => {
      const extra = m[1] ? ` (${m[1]})` : "";
      return [
        `已啟用 Pro 專業版${extra}，感謝支持！`,
        `Pro activated${extra}. Thank you for your support!`,
        `Pro 版認証済み${extra}。ご支援ありがとうございます！`,
        `Pro 활성화됨${extra}. 후원해 주셔서 감사합니다!`,
        `Pro aktiviert${extra}. Vielen Dank!`,
        `Pro activé${extra}. Merci pour votre soutien !`,
        `Pro activado${extra}. ¡Gracias por tu apoyo!`,
        `Pro активирован${extra}. Спасибо за поддержку!`,
      ][i];
    },
  ],
  // RAM freed notification
  [
    /^释放\s*(\d+\s*MB)\s*内存，系统运行更加流畅$/,
    (m, i) => [
      `釋放 ${m[1]} 記憶體，系統執行更加流暢`,
      `Freed ${m[1]} RAM for smoother performance`,
      `${m[1]} のメモリを解放しました`,
      `${m[1]} 메모리를 확보했습니다`,
      `${m[1]} RAM freigegeben`,
      `${m[1]} de RAM libérés`,
      `Se liberaron ${m[1]} de RAM`,
      `Освобождено ${m[1]} ОЗУ`,
    ][i],
  ],
  // Notification tooltips & hidden counts
  [
    /^点击按时间展开\s*·\s*点击图标直接打开\s+(.+)$/,
    (m, i) => [
      `點擊按時間展開 · 點擊圖示直接開啟 ${m[1]}`,
      `Click to expand · Click icon to open ${m[1]}`,
      `クリックで展開・アイコンで ${m[1]} を開く`,
      `클릭하여 펼치기 · 아이콘으로 ${m[1]} 열기`,
      `Klicken zum Öffnen · Symbol öffnet ${m[1]}`,
      `Cliquer pour ouvrir · Icône pour ${m[1]}`,
      `Clic para expandir · Icono abre ${m[1]}`,
      `Клик — раскрыть · Значок — открыть ${m[1]}`,
    ][i],
  ],
  [
    /^点击打开\s+(.+)\s+并清理通知$/,
    (m, i) => [
      `點擊開啟 ${m[1]} 並清理通知`,
      `Click to open ${m[1]} and clear`,
      `クリックで ${m[1]} を開いて消去`,
      `클릭하여 ${m[1]} 열기 및 지우기`,
      `Klicken zum Öffnen von ${m[1]}`,
      `Cliquer pour ouvrir ${m[1]}`,
      `Clic para abrir ${m[1]}`,
      `Открыть ${m[1]} и очистить`,
    ][i],
  ],
  [
    /^您有\s*(\d+)\s*条新的提醒通知$/,
    (m, i) => [
      `您有 ${m[1]} 條新的提醒通知`,
      `You have ${m[1]} new notifications`,
      `${m[1]} 件の新しい通知があります`,
      `새 알림이 ${m[1]}건 있습니다`,
      `${m[1]} neue Benachrichtigungen`,
      `${m[1]} nouvelles notifications`,
      `Tienes ${m[1]} notificaciones nuevas`,
      `Новых уведомлений: ${m[1]}`,
    ][i],
  ],
  // Stack & Bluetooth & FileDrop headers
  [
    /^堆叠顺序[（(](\d+)[）)]\s*·\s*拖动调整$/,
    (m, i) => [
      `堆疊順序（${m[1]}）· 拖動調整`,
      `Stack order (${m[1]}) · Drag to reorder`,
      `スタック順（${m[1]}）・ドラッグで変更`,
      `스택 순서 (${m[1]}) · 드래그로 조정`,
      `Stapel (${m[1]}) · Ziehen zum Sortieren`,
      `Ordre (${m[1]}) · Glisser pour trier`,
      `Orden (${m[1]}) · Arrastra para ordenar`,
      `Порядок (${m[1]}) · Перетащите`,
    ][i],
  ],
  [
    /^滚轮或点击切换设备\s*\((\d+\/\d+)\)$/,
    (m, i) => [
      `滾輪或點擊切換裝置 (${m[1]})`,
      `Scroll or click to switch device (${m[1]})`,
      `ホイール/クリックで機器切替 (${m[1]})`,
      `스크롤/클릭으로 기기 전환 (${m[1]})`,
      `Scrollen/Klicken für nächstes Gerät (${m[1]})`,
      `Défiler ou cliquer pour changer (${m[1]})`,
      `Rueda o clic para cambiar (${m[1]})`,
      `Колесо или клик — смена (${m[1]})`,
    ][i],
  ],
  [
    /^局域网设备[（(]LocalSend\s*·\s*(\d+)[）)]$/,
    (m, i) => [
      `區域網路裝置（LocalSend · ${m[1]}）`,
      `LAN Devices (LocalSend · ${m[1]})`,
      `LAN 機器（LocalSend · ${m[1]}）`,
      `LAN 기기 (LocalSend · ${m[1]})`,
      `LAN-Geräte (LocalSend · ${m[1]})`,
      `Appareils LAN (LocalSend · ${m[1]})`,
      `Equipos LAN (LocalSend · ${m[1]})`,
      `Устройства LAN (LocalSend · ${m[1]})`,
    ][i],
  ],
  // Dates, hours, wind scale
  [
    /^(\d{4})年(\d{1,2})月(\d{1,2})日(?:\s+(.+))?$/,
    (m, i, lang) => {
      const wd = m[4] ? " " + t(m[4], lang) : "";
      if (i === 0 || i === 2) return `${m[1]}年${m[2]}月${m[3]}日${wd}`;
      if (i === 3) return `${m[1]}년 ${m[2]}월 ${m[3]}일${wd}`;
      return `${m[1]}-${String(m[2]).padStart(2, "0")}-${String(m[3]).padStart(2, "0")}${wd}`;
    },
  ],
  [
    /^(\d{4})年(\d{1,2})月$/,
    (m, i) => {
      if (i === 0 || i === 2) return `${m[1]}年${m[2]}月`;
      if (i === 3) return `${m[1]}년 ${m[2]}월`;
      return `${m[1]}-${String(m[2]).padStart(2, "0")}`;
    },
  ],
  [
    /^(\d{1,2})月(\d{1,2})日(?:\s+(.+))?$/,
    (m, i, lang) => {
      const wd = m[3] ? " " + t(m[3], lang) : "";
      if (i === 0 || i === 2) return `${m[1]}月${m[2]}日${wd}`;
      if (i === 3) return `${m[1]}월 ${m[2]}일${wd}`;
      return `${String(m[1]).padStart(2, "0")}/${String(m[2]).padStart(2, "0")}${wd}`;
    },
  ],
  [
    /^(\d{4})年$/,
    (m, i) => (i === 0 || i === 2 ? `${m[1]}年` : i === 3 ? `${m[1]}년` : m[1]),
  ],
  [
    /^(\d{1,2})月$/,
    (m, i) => {
      if (i === 0 || i === 2) return `${m[1]}月`;
      if (i === 3) return `${m[1]}월`;
      const enM = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
      const idx = Number(m[1]) - 1;
      return enM[idx] || m[1];
    },
  ],
  [
    /^(\d{1,2})时$/,
    (m, i) => (i === 0 || i === 2 ? `${m[1]}時` : i === 3 ? `${m[1]}시` : `${String(m[1]).padStart(2, "0")}:00`),
  ],
  [
    /^(\d+)级$/,
    (m, i) => [
      `${m[1]}級`, `Lv.${m[1]}`, `風力${m[1]}`, `${m[1]}등급`, `St.${m[1]}`, `F.${m[1]}`, `Nv.${m[1]}`, `Ур.${m[1]}`,
    ][i],
  ],
  // Bluetooth part suffix
  [
    /^(.+)\s+·\s+(充电中|充电仓|左耳|右耳)$/,
    (m, _i, lang) => `${m[1]} · ${t(m[2], lang)}`,
  ],
  // Finance metrics
  [
    /^今开\s*(\S+)\s*·\s*昨收\s*(\S+)$/,
    (m, i) => [
      `今開 ${m[1]} · 昨收 ${m[2]}`,
      `Open ${m[1]} · Prev ${m[2]}`,
      `始値 ${m[1]}・前日 ${m[2]}`,
      `시가 ${m[1]} · 전일 ${m[2]}`,
      `Eröff. ${m[1]} · Vortag ${m[2]}`,
      `Ouv. ${m[1]} · Préc. ${m[2]}`,
      `Aper. ${m[1]} · Ant. ${m[2]}`,
      `Откр. ${m[1]} · Пред. ${m[2]}`,
    ][i],
  ],
  [
    /^涨跌\s*(\S+)$/,
    (m, i) => [
      `漲跌 ${m[1]}`, `Chg ${m[1]}`, `前日比 ${m[1]}`, `등락 ${m[1]}`, `Änd. ${m[1]}`, `Var. ${m[1]}`, `Var. ${m[1]}`, `Изм. ${m[1]}`,
    ][i],
  ],
  [
    /^高\s*(\S+)$/,
    (m, i) => [`高 ${m[1]}`, `H ${m[1]}`, `高 ${m[1]}`, `고 ${m[1]}`, `H ${m[1]}`, `Max ${m[1]}`, `Máx ${m[1]}`, `Макс ${m[1]}`][i],
  ],
  [
    /^低\s*(\S+)$/,
    (m, i) => [`低 ${m[1]}`, `L ${m[1]}`, `安 ${m[1]}`, `저 ${m[1]}`, `T ${m[1]}`, `Min ${m[1]}`, `Mín ${m[1]}`, `Мин ${m[1]}`][i],
  ],
  [
    /^调价日\s*(\S+)$/,
    (m, i) => [
      `調價日 ${m[1]}`, `Updated ${m[1]}`, `改定日 ${m[1]}`, `조정일 ${m[1]}`, `Stand ${m[1]}`, `MàJ ${m[1]}`, `Fecha ${m[1]}`, `Дата ${m[1]}`,
    ][i],
  ],
  // Update & License & Resize & Test Notification
  [
    /^当前版本\s+(v[\d.]+.*)$/,
    (m, i) => [
      `目前版本 ${m[1]}`,
      `Current version ${m[1]}`,
      `現在のバージョン ${m[1]}`,
      `현재 버전 ${m[1]}`,
      `Aktuelle Version ${m[1]}`,
      `Version actuelle ${m[1]}`,
      `Versión actual ${m[1]}`,
      `Текущая версия ${m[1]}`,
    ][i],
  ],
  [
    /^已激活\s*Pro\s*专业版[（(](.+)[）)]，感谢支持！$/,
    (m, i, lang) => {
      const tier = t(m[1], lang);
      return [
        `已啟用 Pro 專業版（${tier}），感謝支援！`,
        `Pro activated (${tier}). Thank you!`,
        `Pro 認証済み（${tier}）。ありがとうございます！`,
        `Pro 활성화됨 (${tier}). 감사합니다!`,
        `Pro aktiviert (${tier}). Vielen Dank!`,
        `Pro activé (${tier}). Merci !`,
        `Pro activado (${tier}). ¡Gracias!`,
        `Pro активирован (${tier}). Спасибо!`,
      ][i];
    },
  ],
  [
    /^(\d+)\s*列多列扩展需开通\s*Pro\s*专业版$/,
    (m, i) => [
      `${m[1]} 欄多欄擴充需開通 Pro 專業版`,
      `${m[1]}-column layout requires Pro`,
      `${m[1]}列レイアウトは Pro が必要です`,
      `${m[1]}열 확장은 Pro 버전이 필요합니다`,
      `${m[1]}-Spalten-Layout erfordert Pro`,
      `La disposition ${m[1]} col. requiert Pro`,
      `El diseño de ${m[1]} col. requiere Pro`,
      `Макет на ${m[1]} кол. требует Pro`,
    ][i],
  ],
  [
    /^(\d+)\s*列需开通\s*Pro\s*专业版$/,
    (m, i) => [
      `${m[1]} 欄需開通 Pro 專業版`,
      `${m[1]} columns require Pro`,
      `${m[1]}列は Pro が必要です`,
      `${m[1]}열은 Pro가 필요합니다`,
      `${m[1]} Spalten erfordern Pro`,
      `${m[1]} col. requièrent Pro`,
      `${m[1]} col. requieren Pro`,
      `${m[1]} кол. требуют Pro`,
    ][i],
  ],
  [
    /^(\d+)\s*列\s*·\s*拖动调列（4\+列\s*PRO）$/,
    (m, i) => [
      `${m[1]} 欄 · 拖動調欄（4+欄 PRO）`,
      `${m[1]} cols · Drag to resize (4+ PRO)`,
      `${m[1]}列・ドラッグで列幅調整 (4+列 PRO)`,
      `${m[1]}열 · 드래그로 조정 (4+열 PRO)`,
      `${m[1]} Spalten · Ziehen (4+ PRO)`,
      `${m[1]} col. · Glisser (4+ PRO)`,
      `${m[1]} col. · Arrastrar (4+ PRO)`,
      `${m[1]} кол. · Тяните (4+ PRO)`,
    ][i],
  ],
  [
    /^(\d+)\s*列\s*·\s*拖动调列$/,
    (m, i) => [
      `${m[1]} 欄 · 拖動調欄`,
      `${m[1]} cols · Drag to resize`,
      `${m[1]}列・ドラッグで調整`,
      `${m[1]}열 · 드래그로 조정`,
      `${m[1]} Spalten · Ziehen`,
      `${m[1]} col. · Glisser`,
      `${m[1]} col. · Arrastrar`,
      `${m[1]} кол. · Тяните`,
    ][i],
  ],
  [
    /^释放\s+(.+)\s+内存，系统运行更加流畅$/,
    (m, i) => [
      `釋放 ${m[1]} 記憶體，系統運作更加流暢`,
      `Freed ${m[1]} RAM for smoother performance`,
      `${m[1]} のメモリを解放し、動作が快適になりました`,
      `${m[1]} 메모리를 확보해 시스템이 쾌적해졌습니다`,
      `${m[1]} RAM freigegeben für flüssigeren Betrieb`,
      `${m[1]} de RAM libérés pour plus de fluidité`,
      `${m[1]} de RAM liberados para mayor fluidez`,
      `Освобождено ${m[1]} ОЗУ для плавной работы`,
    ][i],
  ],
  // Battery, ColorPicker, Reminders, Countdown
  [
    /^约剩\s*(\d+)h\s*(\d+)m$/,
    (m, i) => [
      `約剩 ${m[1]}h ${m[2]}m`,
      `~${m[1]}h ${m[2]}m left`,
      `残り約 ${m[1]}時間${m[2]}分`,
      `약 ${m[1]}시간 ${m[2]}분 남음`,
      `ca. ${m[1]} Std. ${m[2]} Min.`,
      `~${m[1]}h ${m[2]}m rest.`,
      `~${m[1]}h ${m[2]}m rest.`,
      `~${m[1]}ч ${m[2]}м ост.`,
    ][i],
  ],
  [
    /^切换下一个设备\s*\((\d+\/\d+)\)$/,
    (m, i) => [
      `切換下一個裝置 (${m[1]})`,
      `Next device (${m[1]})`,
      `次の機器へ切替 (${m[1]})`,
      `다음 기기로 전환 (${m[1]})`,
      `Nächstes Gerät (${m[1]})`,
      `Appareil suivant (${m[1]})`,
      `Siguiente equipo (${m[1]})`,
      `След. устройство (${m[1]})`,
    ][i],
  ],
  [
    /^已复制\s+(#[0-9A-Fa-f]{3,8}|[0-9A-Fa-f]{6})$/,
    (m, i) => [
      `已複製 ${m[1]}`,
      `Copied ${m[1]}`,
      `${m[1]} をコピーしました`,
      `${m[1]} 복사됨`,
      `${m[1]} kopiert`,
      `${m[1]} copié`,
      `${m[1]} copiado`,
      `Скопировано ${m[1]}`,
    ][i],
  ],
  [
    /^(\d+)\s*项待办$/,
    (m, i) => [
      `${m[1]} 項待辦`,
      `${m[1]} pending`,
      `${m[1]} 件の予定`,
      `할 일 ${m[1]}건`,
      `${m[1]} offen`,
      `${m[1]} à faire`,
      `${m[1]} pendientes`,
      `Задач: ${m[1]}`,
    ][i],
  ],
  [
    /^今天是目标日[（(](.+)[）)]$/,
    (m, i) => [
      `今天是目標日（${m[1]}）`,
      `Target day is today (${m[1]})`,
      `今日が目標日です（${m[1]}）`,
      `오늘이 목표일입니다 (${m[1]})`,
      `Heute ist der Zieltag (${m[1]})`,
      `Jour J aujourd'hui (${m[1]})`,
      `Hoy es el día meta (${m[1]})`,
      `Сегодня целевой день (${m[1]})`,
    ][i],
  ],
  [
    /^剩\s*(\d+)\s*天$/,
    (m, i) => [
      `剩 ${m[1]} 天`, `${m[1]}d left`, `残り${m[1]}日`, `${m[1]}일 남음`, `Noch ${m[1]} T.`, `${m[1]} j rest.`, `Faltan ${m[1]} d`, `Ост. ${m[1]} д`,
    ][i],
  ],
  [
    /^已过\s*(\d+)\s*天$/,
    (m, i) => [
      `已過 ${m[1]} 天`, `${m[1]}d ago`, `${m[1]}日経過`, `${m[1]}일 경과`, `Vor ${m[1]} T.`, `Il y a ${m[1]} j`, `Hace ${m[1]} d`, `Прошло ${m[1]} д`,
    ][i],
  ],
  [
    /^\+(\d+)\s*天$/,
    (m, i) => [
      `+${m[1]}天`, `+${m[1]}d`, `+${m[1]}日`, `+${m[1]}일`, `+${m[1]}T`, `+${m[1]}j`, `+${m[1]}d`, `+${m[1]}д`,
    ][i],
  ],
  [
    /^(\d{4})\s*年元旦$/,
    (m, i) => [
      `${m[1]} 年元旦`, `New Year ${m[1]}`, `${m[1]}年 元日`, `${m[1]}년 신정`, `Neujahr ${m[1]}`, `Nouvel An ${m[1]}`, `Año Nuevo ${m[1]}`, `Новый год ${m[1]}`,
    ][i],
  ],
  [
    /^(\d{4})\s*年已开启$/,
    (m, i) => [
      `${m[1]} 年已開啟`, `${m[1]} Started`, `${m[1]}年 開始`, `${m[1]}년 시작`, `${m[1]} gestartet`, `${m[1]} commencé`, `${m[1]} iniciado`, `Начало ${m[1]}`,
    ][i],
  ],
  // Calendar & Clock dynamic strings
  [
    /^(\d{4})年\s*(周[一二三四五六日天])\s*·\s*第(\d+)周$/,
    (m, i, lang) => {
      const wd = t(m[2], lang);
      return [
        `${m[1]}年 ${wd} · 第${m[3]}週`,
        `${m[1]} ${wd} · W${m[3]}`,
        `${m[1]}年 ${wd}・第${m[3]}週`,
        `${m[1]}년 ${wd} · ${m[3]}주차`,
        `${m[1]} ${wd} · KW ${m[3]}`,
        `${m[1]} ${wd} · S${m[3]}`,
        `${m[1]} ${wd} · S${m[3]}`,
        `${m[1]} ${wd} · Нед.${m[3]}`,
      ][i];
    },
  ],
  [
    /^(\d{1,2})月(\d{1,2})日\s*·\s*(.+)$/,
    (m, i, lang) => {
      const dt = (i === 0 || i === 2) ? `${m[1]}月${m[2]}日` : i === 3 ? `${m[1]}월 ${m[2]}일` : `${String(m[1]).padStart(2, "0")}/${String(m[2]).padStart(2, "0")}`;
      return `${dt} · ${t(m[3], lang)}`;
    },
  ],
  [
    /^今天\s*·\s*(.+)$/,
    (m, i, lang) => `${t("今天", lang)} · ${t(m[1], lang)}`,
  ],
  [
    /^(.+)\s+(\d+)天后$/,
    (m, i, lang) => {
      const name = t(m[1], lang);
      return [
        `${name} ${m[2]}天後`,
        `${name} in ${m[2]}d`,
        `${name} まで${m[2]}日`,
        `${name} ${m[2]}일 후`,
        `${name} in ${m[2]} T.`,
        `${name} dans ${m[2]} j`,
        `${name} en ${m[2]} d`,
        `${name} через ${m[2]} д`,
      ][i];
    },
  ],
  [
    /^农历(.+)$/,
    (m, i, lang) => [
      `農曆${toTraditionalFallback(m[1])}`,
      `Lunar ${m[1]}`,
      `旧暦${m[1]}`,
      `음력 ${m[1]}`,
      `Mondkal. ${m[1]}`,
      `Lunaire ${m[1]}`,
      `Lunar ${m[1]}`,
      `Лун. ${m[1]}`,
    ][i],
  ],
  [
    /^今日(.+)$/,
    (m, i, lang) => `${t("今天", lang)} · ${t(m[1], lang)}`,
  ],
  [
    /^·\s*第(\d+)周$/,
    (m, i) => [
      `· 第${m[1]}週`, `· W${m[1]}`, `・第${m[1]}週`, `· ${m[1]}주차`, `· KW ${m[1]}`, `· S${m[1]}`, `· S${m[1]}`, `· Нед.${m[1]}`,
    ][i],
  ],
  // Focus dynamic strings
  [
    /^专注\s*(\d+)\s*分钟$/,
    (m, i) => [
      `專注 ${m[1]} 分鐘`, `Focus ${m[1]} min`, `集中 ${m[1]}分`, `집중 ${m[1]}분`, `Fokus ${m[1]} Min.`, `Focus ${m[1]} min`, `Enfoque ${m[1]} min`, `Фокус ${m[1]} мин`,
    ][i],
  ],
  [
    /^自动下一段：([开关])$/,
    (m, i) => {
      const on = m[1] === "开";
      return [
        on ? "自動下一段：開" : "自動下一段：關",
        on ? "Auto-next: On" : "Auto-next: Off",
        on ? "自動継続：オン" : "自動継続：オフ",
        on ? "자동 전환: 켜짐" : "자동 전환: 꺼짐",
        on ? "Auto-Weiter: Ein" : "Auto-Weiter: Aus",
        on ? "Enchaîner : Oui" : "Enchaîner : Non",
        on ? "Auto-seguir: Sí" : "Auto-seguir: No",
        on ? "Автопереход: Вкл" : "Автопереход: Выкл",
      ][i];
    },
  ],
  [
    /^休息时间结束，准备进入第\s*(\d+\/\d+)\s*轮专注[（(](\d+)\s*分钟[）)]$/,
    (m, i) => [
      `休息時間結束，準備進入第 ${m[1]} 輪專注（${m[2]} 分鐘）`,
      `Break over! Ready for focus round ${m[1]} (${m[2]} min)`,
      `休憩終了！第 ${m[1]} ラウンドの集中を開始（${m[2]}分）`,
      `휴식 종료! ${m[1]} 라운드 집중을 시작하세요 (${m[2]}분)`,
      `Pause vorbei! Bereit für Fokusrunde ${m[1]} (${m[2]} Min.)`,
      `Pause terminée ! Prêt pour le cycle ${m[1]} (${m[2]} min)`,
      `¡Descanso terminado! Listo para ronda ${m[1]} (${m[2]} min)`,
      `Перерыв окончен! Раунд фокуса ${m[1]} (${m[2]} мин)`,
    ][i],
  ],
  [
    /^第\s*(\d+\/\d+)\s*轮专注达成，起来活动休息\s*(\d+)\s*分钟吧！$/,
    (m, i) => [
      `第 ${m[1]} 輪專注達成，起來活動休息 ${m[2]} 分鐘吧！`,
      `Round ${m[1]} complete! Take a ${m[2]}-min break.`,
      `第 ${m[1]} ラウンド完了！${m[2]}分間リフレッシュしましょう！`,
      `${m[1]} 라운드 완료! ${m[2]}분간 휴식하세요!`,
      `Runde ${m[1]} geschafft! Mach ${m[2]} Min. Pause.`,
      `Cycle ${m[1]} terminé ! Faites une pause de ${m[2]} min.`,
      `¡Ronda ${m[1]} completada! Descansa ${m[2]} min.`,
      `Раунд ${m[1]} завершён! Отдохните ${m[2]} мин.`,
    ][i],
  ],
  // Weather dynamic strings
  [
    /^最高\s*(-?\d+°)\s*·\s*最低\s*(-?\d+°)$/,
    (m, i) => [
      `最高 ${m[1]} · 最低 ${m[2]}`, `H ${m[1]} · L ${m[2]}`, `最高 ${m[1]}・最低 ${m[2]}`, `최고 ${m[1]} · 최저 ${m[2]}`, `H ${m[1]} · T ${m[2]}`, `Max ${m[1]} · Min ${m[2]}`, `Máx ${m[1]} · Mín ${m[2]}`, `Макс ${m[1]} · Мин ${m[2]}`,
    ][i],
  ],
  [
    /^最高\s*(-?\d+°)\s+最低\s*(-?\d+°)$/,
    (m, i) => [
      `最高 ${m[1]} 最低 ${m[2]}`, `H ${m[1]} L ${m[2]}`, `最高 ${m[1]} 最低 ${m[2]}`, `최고 ${m[1]} 최저 ${m[2]}`, `H ${m[1]} T ${m[2]}`, `Max ${m[1]} Min ${m[2]}`, `Máx ${m[1]} Mín ${m[2]}`, `Макс ${m[1]} Мин ${m[2]}`,
    ][i],
  ],
  [
    /^湿度\s*(\d+%)$/,
    (m, i) => [
      `濕度 ${m[1]}`, `Humidity ${m[1]}`, `湿度 ${m[1]}`, `습도 ${m[1]}`, `Feuchte ${m[1]}`, `Humidité ${m[1]}`, `Humedad ${m[1]}`, `Влажн. ${m[1]}`,
    ][i],
  ],
  [
    /^明天：(.+)$/,
    (m, i, lang) => [
      `明天：${t(m[1], lang)}`, `Tomorrow: ${t(m[1], lang)}`, `明日：${t(m[1], lang)}`, `내일: ${t(m[1], lang)}`, `Morgen: ${t(m[1], lang)}`, `Demain : ${t(m[1], lang)}`, `Mañana: ${t(m[1], lang)}`, `Завтра: ${t(m[1], lang)}`,
    ][i],
  ],
  [
    /^(\d+-\d+)级$/,
    (m, i) => [
      `${m[1]}級`, `Lv.${m[1]}`, `風力${m[1]}`, `${m[1]}등급`, `St.${m[1]}`, `F.${m[1]}`, `Nv.${m[1]}`, `Ур.${m[1]}`,
    ][i],
  ],
  // Gallery, Express, FileDrop, Finance, Horoscope
  [
    /^摄影\s*·\s*(.+)$/,
    (m, i) => [
      `攝影 · ${m[1]}`, `Photo · ${m[1]}`, `写真・${m[1]}`, `사진 · ${m[1]}`, `Foto · ${m[1]}`, `Photo · ${m[1]}`, `Foto · ${m[1]}`, `Фото · ${m[1]}`,
    ][i],
  ],
  [
    /^状态已更新为「(.+)」$/,
    (m, i, lang) => {
      const st = t(m[1], lang);
      return [
        `狀態已更新為「${st}」`, `Status updated to "${st}"`, `ステータスを「${st}」に更新`, `상태가 "${st}"(으)로 변경됨`, `Status aktualisiert: „${st}“`, `Statut mis à jour : « ${st} »`, `Estado actualizado a "${st}"`, `Статус обновлён: «${st}»`,
      ][i];
    },
  ],
  [
    /^已添加\s+(.+)\s+单号，点击右上角可直达官网查询$/,
    (m, i, lang) => {
      const carrier = t(m[1], lang);
      return [
        `已新增 ${carrier} 單號，點擊右上角可直達官網查詢`,
        `Added ${carrier} tracking. Click top-right to open carrier site.`,
        `${carrier} の番号を追加しました。右上から公式サイトで確認できます。`,
        `${carrier} 운송장이 추가되었습니다. 우측 상단에서 조회하세요.`,
        `${carrier}-Sendung hinzugefügt. Oben rechts beim Anbieter prüfen.`,
        `Colis ${carrier} ajouté. Cliquez en haut à droite pour suivre.`,
        `Envío ${carrier} añadido. Pulsa arriba a la derecha para rastrear.`,
        `Трек ${carrier} добавлен. Нажмите вверху справа для проверки.`,
      ][i];
    },
  ],
  [
    /^(.+)包裹$/,
    (m, i, lang) => {
      const c = t(m[1], lang);
      return [
        `${c}包裹`, `${c} Parcel`, `${c} 荷物`, `${c} 택배`, `${c}-Paket`, `Colis ${c}`, `Paquete ${c}`, `Посылка ${c}`,
      ][i];
    },
  ],
  [
    /^(今天|昨天)\s+(\d{1,2}:\d{2})$/,
    (m, _i, lang) => `${t(m[1], lang)} ${m[2]}`,
  ],
  [
    /^在线设备\s*(\d+)\s*台\s*·\s*已收\s*(\d+)\s*个$/,
    (m, i) => [
      `線上裝置 ${m[1]} 台 · 已收 ${m[2]} 個`,
      `${m[1]} online · ${m[2]} received`,
      `オンライン ${m[1]}台・受信 ${m[2]}件`,
      `온라인 ${m[1]}대 · 수신 ${m[2]}개`,
      `${m[1]} online · ${m[2]} empfangen`,
      `${m[1]} en ligne · ${m[2]} reçus`,
      `${m[1]} en línea · ${m[2]} recibidos`,
      `Онлайн: ${m[1]} · Получено: ${m[2]}`,
    ][i],
  ],
  [
    /^(.+)油价$/,
    (m, i, lang) => {
      const city = t(m[1], lang);
      return [
        `${city}油價`, `${city} Fuel`, `${city} 燃料価格`, `${city} 유가`, `${city} Sprit`, `Carburant ${city}`, `Combustible ${city}`, `Топливо ${city}`,
      ][i];
    },
  ],
  [
    /^今日整体节奏平稳向上，(.+)。前期积累的投入开始显现正向回馈，按既定计划推进即可收获满意进展。$/,
    (m, i, lang) => {
      const sub = t(m[1], lang);
      return [
        `今日整體節奏平穩向上，${sub}。前期累積的投入開始顯現正向回饋，按既定計畫推進即可收穫滿意進展。`,
        `Steady upward momentum today — ${sub}. Past efforts begin paying off; stick to your plan for solid progress.`,
        `今日は穏やかな上昇気流。${sub}。これまでの積み重ねが実を結び、計画通りに進めば良い成果が得られます。`,
        `오늘은 안정적인 상승 흐름입니다. ${sub}. 그동안의 노력이 결실을 맺기 시작하니 계획대로 추진해 보세요.`,
        `Heute geht es stetig bergauf – ${sub}. Frühere Mühen zahlen sich aus; bleib einfach bei deinem Plan.`,
        `Rythme positif aujourd'hui : ${sub}. Vos efforts passés portent leurs fruits, suivez votre plan.`,
        `Ritmo positivo hoy: ${sub}. Tus esfuerzos previos dan frutos; sigue tu plan para avanzar.`,
        `Сегодня ровный позитивный ритм: ${sub}. Прошлые усилия приносят плоды — следуйте плану.`,
      ][i];
    },
  ],
  // Backend status & tooltip dynamic patterns
  [
    /^来自\s+(.+)$/,
    (m, i) => [
      `來自 ${m[1]}`, `From ${m[1]}`, `${m[1]} から`, `${m[1]}에서`, `Von ${m[1]}`, `De ${m[1]}`, `De ${m[1]}`, `От ${m[1]}`,
    ][i],
  ],
  [
    /^释放\s+(\d+)\s*MB\s*内存$/,
    (m, i) => [
      `釋放 ${m[1]} MB 記憶體`, `Freed ${m[1]} MB RAM`, `${m[1]} MB のメモリを解放`, `${m[1]} MB 메모리 확보`, `${m[1]} MB RAM freigegeben`, `${m[1]} Mo de RAM libérés`, `${m[1]} MB de RAM liberados`, `Освобождено ${m[1]} МБ ОЗУ`,
    ][i],
  ],
  [
    /^录屏已保存为\s*GIF\s*并复制到剪贴板[（(](\d+)\s*帧[）)]$/,
    (m, i) => [
      `錄影已儲存為 GIF 並複製到剪貼簿（${m[1]} 幀）`, `GIF saved & copied (${m[1]} frames)`, `GIF を保存してコピー（${m[1]} フレーム）`, `GIF 저장 및 복사됨 (${m[1]}프레임)`, `GIF gespeichert & kopiert (${m[1]} Bilder)`, `GIF enregistré et copié (${m[1]} img)`, `GIF guardado y copiado (${m[1]} fotog.)`, `GIF сохранён и скопирован (${m[1]} кадр.)`,
    ][i],
  ],
  [
    /^录屏已保存为\s*GIF[（(](\d+)\s*帧[）)]$/,
    (m, i) => [
      `錄影已儲存為 GIF（${m[1]} 幀）`, `GIF saved (${m[1]} frames)`, `GIF を保存しました（${m[1]} フレーム）`, `GIF 저장됨 (${m[1]}프레임)`, `GIF gespeichert (${m[1]} Bilder)`, `GIF enregistré (${m[1]} img)`, `GIF guardado (${m[1]} fotog.)`, `GIF сохранён (${m[1]} кадр.)`,
    ][i],
  ],
  [
    /^已取色\s+(#[0-9A-Fa-f]{6})$/,
    (m, i) => [
      `已取色 ${m[1]}`, `Picked ${m[1]}`, `${m[1]} を取得`, `${m[1]} 추출됨`, `Farbe ${m[1]} gewählt`, `Couleur ${m[1]}`, `Color ${m[1]}`, `Выбран цвет ${m[1]}`,
    ][i],
  ],
  [
    /^已接收：(.+)$/,
    (m, i) => [
      `已接收：${m[1]}`, `Received: ${m[1]}`, `受信：${m[1]}`, `수신됨: ${m[1]}`, `Empfangen: ${m[1]}`, `Reçu : ${m[1]}`, `Recibido: ${m[1]}`, `Получено: ${m[1]}`,
    ][i],
  ],
  [
    /^正在向\s+(.+)\s+发送\s+(\d+)\s+个文件\.\.\.$/,
    (m, i) => [
      `正在向 ${m[1]} 傳送 ${m[2]} 個檔案...`, `Sending ${m[2]} file(s) to ${m[1]}...`, `${m[1]} へ ${m[2]} 件送信中...`, `${m[1]}에 파일 ${m[2]}개 전송 중...`, `Sende ${m[2]} Datei(en) an ${m[1]}...`, `Envoi de ${m[2]} fichier(s) à ${m[1]}...`, `Enviando ${m[2]} archivo(s) a ${m[1]}...`, `Отправка ${m[2]} файл(ов) на ${m[1]}...`,
    ][i],
  ],
  [
    /^已成功向\s+(.+)\s+发送\s+(\d+)\s+个文件$/,
    (m, i) => [
      `已成功向 ${m[1]} 傳送 ${m[2]} 個檔案`, `Sent ${m[2]} file(s) to ${m[1]}`, `${m[1]} へ ${m[2]} 件送信しました`, `${m[1]}에 파일 ${m[2]}개 전송 완료`, `${m[2]} Datei(en) an ${m[1]} gesendet`, `${m[2]} fichier(s) envoyé(s) à ${m[1]}`, `${m[2]} archivo(s) enviado(s) a ${m[1]}`, `Отправлено ${m[2]} файл(ов) на ${m[1]}`,
    ][i],
  ],
  [
    /^新版本\s+(v[\d.]+.*)\s+已就绪，点击立即更新$/,
    (m, i) => [
      `新版本 ${m[1]} 已就緒，點擊立即更新`, `${m[1]} is ready. Click to update now.`, `新バージョン ${m[1]} の準備完了・クリックで更新`, `새 버전 ${m[1]} 준비됨, 클릭하여 업데이트`, `Version ${m[1]} bereit – jetzt aktualisieren`, `Version ${m[1]} prête – cliquer pour installer`, `Versión ${m[1]} lista – pulsa para actualizar`, `Версия ${m[1]} готова — нажмите для обновления`,
    ][i],
  ],
  [
    /^正在后台下载\s+(v[\d.]+.*)\.\.\.$/,
    (m, i) => [
      `正在背景下載 ${m[1]}...`, `Downloading ${m[1]} in background...`, `${m[1]} をバックグラウンドでダウンロード中...`, `${m[1]} 백그라운드 다운로드 중...`, `Lade ${m[1]} im Hintergrund...`, `Téléchargement de ${m[1]} en arrière-plan...`, `Descargando ${m[1]} en segundo plano...`, `Фоновая загрузка ${m[1]}...`,
    ][i],
  ],
  [
    /^正在下载\s+(v[\d.]+.*)\s+\((\d+%)\)$/,
    (m, i) => [
      `正在下載 ${m[1]} (${m[2]})`, `Downloading ${m[1]} (${m[2]})`, `${m[1]} をダウンロード中 (${m[2]})`, `${m[1]} 다운로드 중 (${m[2]})`, `Lade ${m[1]} (${m[2]})`, `Téléchargement ${m[1]} (${m[2]})`, `Descargando ${m[1]} (${m[2]})`, `Загрузка ${m[1]} (${m[2]})`,
    ][i],
  ],
  // Generic trailing count e.g. "微信（3）" / "系统通知 (2)" — MUST stay last
  [
    /^(.+?)\s*[（(](\d+)[）)]$/,
    (m, i, lang) => {
      const head = t(m[1], lang);
      if (i === 0 || i === 2) return `${head}（${m[2]}）`;
      return `${head} (${m[2]})`;
    },
  ],
];

// ---------- Simplified -> Traditional Chinese Fallback Converter ----------
const S2T_TERMS = [
  ["软件", "軟體"], ["硬件", "硬體"], ["内存", "記憶體"], ["磁盘", "磁碟"],
  ["网络", "網路"], ["默认", "預設"], ["设置", "設定"], ["文件", "檔案"],
  ["视频", "影片"], ["音频", "音訊"], ["屏幕", "螢幕"], ["窗口", "視窗"],
  ["鼠标", "滑鼠"], ["插件", "外掛"], ["组件", "元件"], ["链接", "連結"],
  ["剪切板", "剪貼簿"], ["剪贴板", "剪貼簿"], ["激活", "啟用"], ["信息", "資訊"],
  ["程序", "程式"], ["支持", "支援"], ["登录", "登入"], ["退出", "結束"],
  ["布局", "版面"], ["界面", "介面"], ["图标", "圖示"], ["托盘", "系統匣"],
  ["快捷键", "快速鍵"], ["复制", "複製"], ["粘贴", "貼上"], ["导出", "匯出"],
  ["导入", "匯入"], ["预览", "預覽"], ["缓存", "快取"], ["刷新", "重新整理"],
  ["设备", "裝置"], ["切换", "切換"], ["唤出", "喚出"], ["隐藏", "隱藏"],
  ["权限", "權限"], ["状态", "狀態"], ["数据", "資料"], ["菜单", "選單"],
  ["启动", "啟動"], ["开机", "開機"], ["更新", "更新"], ["下载", "下載"],
  ["安装", "安裝"], ["重启", "重新啟動"], ["卸载", "解除安裝"], ["账户", "帳戶"],
  ["授权", "授權"], ["专业版", "專業版"], ["免费版", "免費版"], ["反馈", "意見回饋"],
];
const S2T_SRC = "个为义乐习书买乱争于亚产亲亿仅从仓仪们件价优会传伤伦伪体余作你佣佩佳供依侦侧保信修俱倾假偏停健偶偷偿储允充免兑入全关兴养兼兽内册再写军农冠冬冰冲决况冷净准凉凌减凑凝几凡凤凭凯击函凿划列则创初删判别利刮到制刷刺刻剂前剑剧剪副割力劝办功加务劣动助努劫励劲劳势勤匀包化北汇匹区医十千升协单卖卫印危即却卷厂厅历压厌厕厘厚原去参又发叔取受变叙口另只叫召叮可台叶号司叹吃合吉吊同名后吐向吓吕吗君吝吞否吧含听启吴吸吹吻吼呀呆呈告员鸣呢周味命和咏咨咬咱哀品哄哇哈响哑哗哥哦哨哪哭哲唉唐唤售唯唱商啊问啸善喊喜喝喧喻丧乔营团园围固国图圆圈土圣在场坏块坚坛坝坞坟坠坡垒垦垫垮埂埃埋城域培基堂堆堕堡堪报堵塌塑塔涂塞填境增墨壁压壮声壳处备复夏够头夸夹夺奖套奥妆妇妈妥妨妹妻姆姐姑姓委姿威娃娄娇娜娘娱婚婴婆婉娶婪媚媒嫂嫁嫌嫩子孔孕字存孙孝孟季孤学孩宁它宅宇守安宋完宏宗官宙定宛宜宝实宠审客宣室宪宫害宴宵家容宽宾宿寂寄密富寒寓寝察寡寥寨寸对寻导寿将尊小少尔尘尚尝尤就尺尼尽尾局层居届屈屉屋屏展属山岁岂岗岛岩岭岳岸峡峰峻崇崎崖崩崭嵌巍川州巡工左巧巨巩巫差己已巴巷币市布帅师希帐帕帖帘帝带帧席帮常帽幅幕干平年并幸幻幼幽广庄庆庇床序库应底店庙府庞废度座庭康庸廉廊廓延建开异弃弄弊式引弗弘弛弟张弥弦弯弱弹强归当录形彩彬彭彰影役彻彼往征径待很律徐徒得徘徙御复微德徽心必忆忌忍志忘忙忠忧快念忽态怀怒怕怜思怠急性别总恋恳恶恼悄悉悔悟悠患悦悬悯悲悼情惊惑惜惠惧惨惩惫惭惯惰想惹愁愈愉意愚感愧愿慈慌慎慑慕慢慧慨慰慷憋憎怜懂懈懊懒懦戏成我戒战截戴户房所扁扇手才扎扑扒打扔托扛扣执扩扫扬扭扮扯扰扳扶批找承技抄把抑抓投抖抗折抚抛抢护报披抬抱抵抹抽押拐拒拓拔拖拘拙招拜拟拢拣拥拦拧拨择括拭拯拱拳拴拷拼拾拿持挂指按挑挖挚挤挥挪振挺挽捂捆捉损换捣据捶捷掀授掉掌掏排掖掘掠探接控推掩措掷揉描提插握揣援搀搁搂搅搏搓搜搞搬搭携摄摆摇摊摔摘摧摩摸撑撒撕撞撤播撮撰扑撵撼擂操擎擦攀攒支收改攻放政故效敌敏救教敛敞敢散敬数敲整敷文斑斗料斜斥断斯新方施旁旅旋族旗无既日旦旧旨早旬旱时旺昂昆昌明昏易星映春昨昭是显晃晋晒晓晕晚晨普景晰晴晶智暂暑暖暗暮暴曲更书曹曼曾替最月有朋服朗望朝期木未末本术朱朴机杀杂权杆李杏材村束条来杨杭杯杰松板极构析枕林果枝枪枫架柏某染柔柜柠查柬柱柳柴标栈栋栏树栖样根格栽桃框案桌桐桑桓桥桶梁梅梓梗梢梦梨梯械梳检棉棋棍棒棕棚森棱棵棺椅植椎椒椭椰杨楼概榜榨荣榴槽乐樊标模横樱橡橱欢欣欧欲欺款歉歌正此步武歧歪岁历归歹死歼殃残陨段杀殿毁母每毒比毕毛毫氏民气氧氨氢氮氯水永汁求汇汉汗汝江池污汤汪汰汲决汽沃沈沉沙沟没沥沦沧沪沫沮河沸油治沼沿泄泉泊法泛泡波泣泥注泪泰泳泽洁洋洒洗洛洞津洪洲活洼洽派流浅测济浑浓浙浦浩浪浮浴海浸涂消涉涌润涨涩涯液涵淋淑淘淡淤净淫深混添清渊渍渐渔渗渠渡渣温港渴游渺湖湘湾湿溃溅溉源溜溢溪溯溶溺滋滑满滤滥滨滩滴漂漆漏演漠漫漱涨渐漾潜潭潮澈澄浇澎澳激濒瀑灌火灭灯灰灵灶灼灾灿炉炊炎炒炕炫炭炮炸点炼烂烃烈烘烤烦烧热焦焰然煅煌煎煞煤照煮煽熊熄熔熙熟燃燕燥爆爪爬爱爵父爷爽片版牌牙牛牧物牲牵特牺犀犬犯状犹狂狐狗狠独狭狮狱狼猎猛猜猪猫献猴猾猿狱玄率玉王玛玩玫环现玲玻珊珍珠班球理琉琐琢琴琵琶瑞瑟瑰瑶璃瓜瓢瓦瓶瓷甘甚甜生甥产用田由甲申电男甸画畅界畏畔留畜略番疆疏疑疗疫疯疲疼疾症痕痛痴痹瘟瘤瘦瘫瘾癸登白百皂的皆皇皮皱盆盈益盏盐监盒盔盖盗盘盛盟目盲直相盼盾省眉看真眠眨眩眶眼着睁睛睡督睦瞄瞎瞒瞧矛矣知短矮矫石矿码砂砌砍研砖砚破砸砾础硅硕硝硫硬确硼碎碗碘碟碧碰碱碳磁磨磷示礼社祖祝神祟祥票祭禁祸禄禅福秀私秋种科秒秘租秤秦秧秩积称移税程稍稳稻稿穆穴究穷空穿突窃窄窗窝窟窥立竖站竞章童端竹笑笔笛符笨第笼等筋筑筒答策筛筹签简算管箭箱篇篮篱籍米类粉粒粗粘粮粹精糊糕糖糟糠系素索紧紫累繁纠红纤约级纪纬纯纲纳纵纷纸纹纺纽线练组绅细织终绊绍经绑绒结绕绘给络绝绞统绢绣继绩绪续绰绳维绵绷综绿缀缅缆缉缓缔编缘缚缝缠缩缴网罗罚罢罩罪置署羊美羞群羡义羽翁翅翔翘翠翻翼老考者而耐耍耕耗耳耸耻耽聊聋职联聘聚聪肉肌肚肝肠股肢肤肥肩肯育肺肾胃胆背胎胖胞胡胶胸能脂脆脉脊脏脑脓脚脱脸脾腊腐腕腥腰腹腾腿臂臆臣自臭至致臼舅与兴举旧舌舍舒舞舟航般舰舱船良色艳艺节芋芒芜芦芬芭花芳芹芽苇苍苏苑苔苗苛苞苟若苦英苹范茄茅茎茧荐草荒荣药荷茶荆荡荤荧荫莓莫莱莲获莹莺莽菇菊菌菜菠菩菱菲萌萎萝萤营萧萨落著葛葡董葫芦葬葱葵蒂蒋蒙蒜蒲蒸蓄蓉盖蓑蓝蓟蓬蔑蔓蔗蔚蔡蔬蔽蕉蕊蕴蕾薄薪薯藏藤藩藻蘑虎虏虐虑虚虫虹虽虾蚀蚁蚂蚊蚕蛋蛙蛛蛤蛮蛰蛾蜂蜗蝉蜡蝇蝎蟹蠕血行街衡衣补表衫衬衰衷袋袍袖被袭裁裂装裕裤裙裸裹褐褒襟西要覆见观规觅视览觉角解触言誉警计订认讥讨让训议讯记讲讳讶许论讼讽设访诀证评诅识诈诉诊词译试诗诚话诞诡询诣该详语误诱诲说诵请诸诺读课谁调谅谈谊谋谍谎谐谓谚谜谢谣谦谨谱谭譬谷豆象豪猪貌贝贞负贡财责贤败账货质贩贪贫贬购贮贯贱贴贵贷贸费贺贼贾贿赁赂赃资赊赋赌赎赏赐赔赖赘赚赛赞赠赢赤赫走赴赵赶起趁超越趋趟趣足跃跋跌跑距跟跨跪路跳踏踩踢踪蹲躁身躲车轧轨轩转轮软轰轴轻载轿较辅辆辈辉辑输幅辖辕辛辞辨辩农迅迎近返还这进远违连迟追退送适逃逆选逊透逐递途逗通逛逝速造逢逻逼逾遇遍道遗遥遭遮遵避邀迈那邦邪邮邻郁郊郎郑部郭都鄂乡鄙配酒酬酷酸醉醒采释里重野量金针钉钓钙钝钞钟钠钢钥钦钩钮钱钳钻钾铁铃铅铆铜铝铡铣铭铬铲银铸铺链销锁锄锅锈锋锌锐错锚锡锣锤锥锦锨锭键锯锰镇镊镜镣长门闪闭问闯闰闲间闷闸闹闺闻闽阀阁阅阉阎阐阔队防阳阴阵阶阻阿附际陆陈陋陌降限陕院除险陪陵陶陷隅隆随隐隔障隶难雀雁雄雅集雇雌雏雕雨雪雯雳零雷雾需震霉霍霜霞露霸霹青静非靠面革靴靶鞋鞍鞠韦韧韩音韵页顶项顺须顽顾顿颁颂预颅领颇颈颊频颓颖颗题颜额风飘飙飞食饥饭饮饰饱饲饵饶饺饼饿馁馆馋首香马驭驯驰驱驳驴驶驷驸驹驻驼驾驿骂骄骆骇验骏骑骗骚骤骨高鬓斗闹鬼魁魂魄魅魔鱼鲁鲜鲤鲫鲸鳄鸟鸡鸣鸥鸦鸭鸯鸳鸵鸽鸿鹅鹊鹏鹤鹰鹿麦麻黄黎黑默鼓鼠鼻齐齿龄龙龟";
const S2T_DST = "個為義樂習書買亂爭於亞產親億僅從倉儀們件價優會傳傷倫偽體餘作你傭佩佳供依偵側保信修俱傾假偏停健偶偷償儲允充免兌入全關興養兼獸內冊再寫軍農冠冬冰衝決況冷淨準涼凌減湊凝幾凡鳳憑凱擊函鑿劃列則創初刪判別利刮到制刷刺刻劑前劍劇剪副割力勸辦功加務劣動助努劫勵勁勞勢勤勻包化北匯匹區醫十千升協單賣衛印危即卻卷廠廳歷壓厭廁厘厚原去參又發叔取受變敘口另只叫召叮可台葉號司嘆吃合吉吊同名後吐向嚇呂嗎君吝吞否吧含聽啟吳吸吹吻吼呀呆呈告員鳴呢周味命和詠咨咬咱哀品哄哇哈響啞嘩哥哦哨哪哭哲唉唐喚售唯唱商啊問嘯善喊喜喝喧喻喪喬營團園圍固國圖圓圈土聖在場壞塊堅壇壩塢墳墜坡壘墾墊垮埂埃埋城域培基堂堆墮堡堪報堵塌塑塔塗塞填境增墨壁壓壯聲殼處備復夏夠頭誇夾奪獎套奧妝婦媽妥妨妹妻姆姐姑姓委姿威娃婁嬌娜娘娛婚嬰婆婉娶婪媚媒嫂嫁嫌嫩子孔孕字存孫孝孟季孤學孩寧它宅宇守安宋完宏宗官宙定宛宜寶實寵審客宣室憲宮害宴宵家容寬賓宿寂寄密富寒寓寢察寡寥寨寸對尋導壽將尊小少爾塵尚嘗尤就尺尼盡尾局層居屆屈屜屋屏展屬山歲豈崗島岩嶺岳岸峽峰峻崇崎崖崩嶄嵌巍川州巡工左巧巨鞏巫差己已巴巷幣市布帥師希帳帕帖簾帝帶幀席幫常帽幅幕干平年並幸幻幼幽廣莊慶庇床序庫應底店廟府龐廢度座庭康庸廉廊廓延建開異棄弄弊式引弗弘弛弟張彌弦彎弱彈強歸當錄形彩彬彭彰影役徹彼往征徑待很律徐徒得徘徙御復微德徽心必憶忌忍志忘忙忠憂快念忽態懷怒怕憐思怠急性別總戀懇惡惱悄悉悔悟悠患悅懸憫悲悼情驚惑惜惠懼慘懲憊慚慣惰想惹愁愈愉意愚感愧願慈慌慎懾慕慢慧慨慰慷憋憎憐懂懈懊懶懦戲成我戒戰截戴戶房所扁扇手才扎撲扒打扔托扛扣執擴掃揚扭扮扯擾扳扶批找承技抄把抑抓投抖抗折撫拋搶護報披抬抱抵抹抽押拐拒拓拔拖拘拙招拜擬攏揀擁攔擰撥擇括拭拯拱拳拴拷拼拾拿持掛指按挑挖摯擠揮挪振挺挽捂捆捉損換搗據捶捷掀授掉掌掏排掖掘掠探接控推掩措擲揉描提插握揣援攙擱摟攪搏搓搜搞搬搭攜攝擺搖攤摔摘摧摩摸撐撒撕撞撤播撮撰撲攆撼擂操擎擦攀攢支收改攻放政故效敵敏救教斂敞敢散敬數敲整敷文斑斗料斜斥斷斯新方施旁旅旋族旗無既日旦舊旨早旬旱時旺昂昆昌明昏易星映春昨昭是顯晃晉曬曉暈晚晨普景晰晴晶智暫暑暖暗暮暴曲更書曹曼曾替最月有朋服朗望朝期木未末本術朱朴機殺雜權桿李杏材村束條來楊杭杯傑松板極構析枕林果枝槍楓架柏某染柔櫃檸查柬柱柳柴標棧棟欄樹棲樣根格栽桃框案桌桐桑桓橋桶梁梅梓梗梢夢梨梯械梳檢棉棋棍棒棕棚森棱棵棺椅植椎椒橢椰楊樓概榜榨榮榴槽樂樊標模橫櫻橡櫥歡欣歐欲欺款歉歌正此步武歧歪歲歷歸歹死殲殃殘隕段殺殿毀母每毒比畢毛毫氏民氣氧氨氫氮氯水永汁求匯漢汗汝江池污湯汪汰汲決汽沃沈沉沙溝沒瀝淪滄滬沫沮河沸油治沼沿泄泉泊法泛泡波泣泥注淚泰泳澤潔洋灑洗洛洞津洪洲活窪洽派流淺測濟渾濃浙浦浩浪浮浴海浸塗消涉湧潤漲澀涯液涵淋淑淘淡淤淨淫深混添清淵漬漸漁滲渠渡渣溫港渴遊渺湖湘灣濕潰濺溉源溜溢溪溯溶溺滋滑滿濾濫濱灘滴漂漆漏演漠漫漱漲漸漾潛潭潮澈澄澆澎澳激瀕瀑灌火滅燈灰靈灶灼災燦爐炊炎炒炕炫炭炮炸點煉爛烴烈烘烤煩燒熱焦焰然煅煌煎煞煤照煮煽熊熄熔熙熟燃燕燥爆爪爬愛爵父爺爽片版牌牙牛牧物牲牽特犧犀犬犯狀猶狂狐狗狠獨狹獅獄狼獵猛猜豬貓獻猴猾猿獄玄率玉王瑪玩玫環現玲玻珊珍珠班球理琉瑣琢琴琵琶瑞瑟瑰瑤璃瓜瓢瓦瓶瓷甘甚甜生甥產用田由甲申電男甸畫暢界畏畔留畜略番疆疏疑療疫瘋疲疼疾症痕痛痴痹瘟瘤瘦癱癮癸登白百皂的皆皇皮皺盆盈益盞鹽監盒盔蓋盜盤盛盟目盲直相盼盾省眉看真眠眨眩眶眼著睜睛睡督睦瞄瞎瞞瞧矛矣知短矮矯石礦碼砂砌砍研磚硯破砸礫礎硅碩硝硫硬確硼碎碗碘碟碧碰鹼碳磁磨磷示禮社祖祝神祟祥票祭禁禍祿禪福秀私秋種科秒秘租秤秦秧秩積稱移稅程稍穩稻稿穆穴究窮空穿突竊窄窗窩窟窺立豎站競章童端竹笑筆笛符笨第籠等筋築筒答策篩籌簽簡算管箭箱篇籃籬籍米類粉粒粗粘糧粹精糊糕糖糟糠系素索緊紫累繁糾紅纖約級紀緯純綱納縱紛紙紋紡紐線練組紳細織終絆紹經綁絨結繞繪給絡絕絞統絹繡繼績緒續綽繩維綿繃綜綠綴緬纜緝緩締編緣縛縫纏縮繳網羅罰罷罩罪置署羊美羞群羨義羽翁翅翔翹翠翻翼老考者而耐耍耕耗耳聳恥耽聊聾職聯聘聚聰肉肌肚肝腸股肢膚肥肩肯育肺腎胃膽背胎胖胞胡膠胸能脂脆脈脊臟腦膿腳脫臉脾臘腐腕腥腰腹騰腿臂臆臣自臭至致臼舅與興舉舊舌舍舒舞舟航般艦艙船良色艷藝節芋芒蕪蘆芬芭花芳芹芽葦蒼蘇苑苔苗苛苞苟若苦英蘋範茄茅莖繭薦草荒榮藥荷茶荊蕩葷熒蔭莓莫萊蓮獲瑩鶯莽菇菊菌菜菠菩菱菲萌萎蘿螢營蕭薩落著葛葡董葫蘆葬蔥葵蒂蔣蒙蒜蒲蒸蓄蓉蓋蓑藍薊蓬蔑蔓蔗蔚蔡蔬蔽蕉蕊蘊蕾薄薪薯藏藤藩藻蘑虎虜虐慮虛蟲虹雖蝦蝕蟻螞蚊蠶蛋蛙蛛蛤蠻蟄蛾蜂蝸蟬蠟蠅蠍蟹蠕血行街衡衣補表衫襯衰衷袋袍袖被襲裁裂裝裕褲裙裸裹褐褒襟西要覆見觀規覓視覽覺角解觸言譽警計訂認譏討讓訓議訊記講諱訝許論訟諷設訪訣證評詛識詐訴診詞譯試詩誠話誕詭詢詣該詳語誤誘誨說誦請諸諾讀課誰調諒談誼謀諜謊諧謂諺謎謝謠謙謹譜譚譬谷豆象豪豬貌貝貞負貢財責賢敗賬貨質販貪貧貶購貯貫賤貼貴貸貿費賀賊賈賄賃賂贓資賒賦賭贖賞賜賠賴贅賺賽贊贈贏赤赫走赴趙趕起趁超越趨趟趣足躍跋跌跑距跟跨跪路跳踏踩踢蹤蹲躁身躲車軋軌軒轉輪軟轟軸輕載轎較輔輛輩輝輯輸幅轄轅辛辭辨辯農迅迎近返還這進遠違連遲追退送適逃逆選遜透逐遞途逗通逛逝速造逢邏逼逾遇遍道遺遙遭遮遵避邀邁那邦邪郵鄰郁郊郎鄭部郭都鄂鄉鄙配酒酬酷酸醉醒采釋里重野量金針釘釣鈣鈍鈔鐘鈉鋼鑰欽鉤鈕錢鉗鑽鉀鐵鈴鉛鉚銅鋁鍘銑銘鉻鏟銀鑄鋪鏈銷鎖鋤鍋鏽鋒鋅銳錯錨錫鑼錘錐錦鍁錠鍵鋸錳鎮鑷鏡鐐長門閃閉問闖閏閒間悶閘鬧閨聞閩閥閣閱閹閻闡闊隊防陽陰陣階阻阿附際陸陳陋陌降限陝院除險陪陵陶陷隅隆隨隱隔障隸難雀雁雄雅集雇雌雛雕雨雪雯靂零雷霧需震霉霍霜霞露霸霹青靜非靠面革靴靶鞋鞍鞠韋韌韓音韻頁頂項順須頑顧頓頒頌預顱領頗頸頰頻頹穎顆題顏額風飄飆飛食飢飯飲飾飽飼餌饒餃餅餓餒館饞首香馬馭馴馳驅駁驢駛駟駙駒駐駝駕驛罵驕駱駭驗駿騎騙騷驟骨高鬢鬥鬧鬼魁魂魄魅魔魚魯鮮鯉鯽鯨鱷鳥雞鳴鷗鴉鴨鴦鴛鴕鴿鴻鵝鵲鵬鶴鷹鹿麥麻黃黎黑默鼓鼠鼻齊齒齡龍龜";
let s2tMap = null;
function toTraditionalFallback(str) {
  let out = str;
  for (const [s, tStr] of S2T_TERMS) {
    if (out.includes(s)) out = out.split(s).join(tStr);
  }
  if (!s2tMap) {
    s2tMap = new Map();
    const len = Math.min(S2T_SRC.length, S2T_DST.length);
    for (let i = 0; i < len; i++) {
      if (S2T_SRC[i] !== S2T_DST[i]) s2tMap.set(S2T_SRC[i], S2T_DST[i]);
    }
  }
  let res = "";
  for (let i = 0; i < out.length; i++) {
    const ch = out[i];
    res += s2tMap.get(ch) || ch;
  }
  return res;
}

const HAS_CJK = /[\u4e00-\u9fff]/;

// Reverse lookup map for recovering canonical zh-CN keys if a translated string is fed back in
let reversePhraseMap = null;
function getReversePhraseMap() {
  if (reversePhraseMap) return reversePhraseMap;
  reversePhraseMap = new Map();
  const keys = Object.keys(PHRASES);
  for (let k = 0; k < keys.length; k++) {
    const zh = keys[k];
    const arr = PHRASES[zh];
    for (let i = 0; i < arr.length; i++) {
      const v = arr[i];
      if (!v || v === zh || PHRASES[v]) continue;
      if (!HAS_CJK.test(v) && v.length <= 2) continue;
      if (!reversePhraseMap.has(v)) {
        reversePhraseMap.set(v, zh);
      }
    }
  }
  return reversePhraseMap;
}

function canonicalizeSource(text) {
  if (typeof text !== "string" || !text) return text || "";
  const mSpace = /^(\s*)([\s\S]*?)(\s*)$/.exec(text);
  const lead = mSpace ? mSpace[1] : "";
  const core = mSpace ? mSpace[2] : text;
  const trail = mSpace ? mSpace[3] : "";
  if (!core) return text;
  if (PHRASES[core]) return text;
  const rev = getReversePhraseMap().get(core);
  if (rev) return lead + rev + trail;
  return text;
}

/**
 * Translate a Chinese UI string into the target language.
 * Preserves leading/trailing whitespace.
 */
export function t(text, lang = currentLang) {
  if (typeof text !== "string" || !text) return text || "";
  const l = normalizeLanguage(lang);
  if (l === "zh-CN") return text;
  if (!HAS_CJK.test(text)) return text;

  const mSpace = /^(\s*)([\s\S]*?)(\s*)$/.exec(text);
  const lead = mSpace ? mSpace[1] : "";
  const core = mSpace ? mSpace[2] : text;
  const trail = mSpace ? mSpace[3] : "";
  if (!core) return text;

  const idx = LANG_INDEX[l];
  const exact = PHRASES[core];
  if (exact && exact[idx]) {
    return lead + exact[idx] + trail;
  }

  for (let i = 0; i < PATTERNS.length; i++) {
    const [re, fn] = PATTERNS[i];
    const m = re.exec(core);
    if (m) {
      const rep = fn(m, idx, l);
      if (rep) return lead + rep + trail;
    }
  }

  // Compound string decomposition for multiline, middle-dot ("A · B"), and parenthesized ("A (B)") tooltips/labels
  if (core.includes("\n")) {
    const lines = core.split("\n");
    let anyChanged = false;
    const mapped = lines.map((line) => {
      const tr = t(line, l);
      if (tr !== line) anyChanged = true;
      return tr;
    });
    if (anyChanged) return lead + mapped.join("\n") + trail;
  }

  if (core.includes("·")) {
    const parts = core.split(/\s*·\s*/);
    if (parts.length >= 2) {
      let anyChanged = false;
      const mapped = parts.map((p) => {
        const tr = t(p, l);
        if (tr !== p) anyChanged = true;
        return tr;
      });
      if (anyChanged) {
        const sep = l === "ja" ? "・" : " · ";
        return lead + mapped.join(sep) + trail;
      }
    }
  }

  const parenMatch = /^(.+?)\s*([（(])([^（）()]+)([）)])$/.exec(core);
  if (parenMatch) {
    const head = t(parenMatch[1], l);
    const inner = t(parenMatch[3], l);
    if (head !== parenMatch[1] || inner !== parenMatch[3]) {
      const useFull = (l === "zh-TW" || l === "ja") && parenMatch[2] === "（";
      const combined = useFull ? `${head}（${inner}）` : `${head} (${inner})`;
      return lead + combined + trail;
    }
  }

  if (l === "zh-TW") {
    return lead + toTraditionalFallback(core) + trail;
  }
  return text;
}

// ---------- Lossless WeakMap DOM Translator ----------
// Store { orig, last } so switching between any two languages (including zh-TW <-> ja <-> en)
// never mistakes our own previously rendered translation for new dynamic Chinese content.
const TEXT_STATE = new WeakMap(); // Text -> { orig: string, last: string }
const ATTR_STATE = new WeakMap(); // Element -> { [attrName]: { orig: string, last: string } }
const TRANSLATED_ATTRS = ["title", "placeholder", "aria-label", "data-m1-tip", "data-tip", "alt"];
const SKIP_ATTR_TAGS = new Set(["SCRIPT", "STYLE", "NOSCRIPT"]);
const SKIP_TEXT_TAGS = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEXTAREA", "CODE", "PRE", "SVG"]);
let isApplyingDom = false;

function isSkippedAttrElement(el) {
  if (!el || el.nodeType !== 1) return false;
  if (SKIP_ATTR_TAGS.has(el.tagName)) return true;
  if (el.hasAttribute("data-no-i18n")) return true;
  return false;
}

function isSkippedTextElement(el) {
  if (!el || el.nodeType !== 1) return false;
  if (SKIP_TEXT_TAGS.has(el.tagName)) return true;
  if (el.hasAttribute("data-no-i18n")) return true;
  return false;
}

function isInsideSkippedText(node) {
  let cur = node.nodeType === 1 ? node : node.parentElement;
  while (cur) {
    if (isSkippedTextElement(cur)) return true;
    cur = cur.parentElement;
  }
  return false;
}

export function getOriginalAttr(el, attr) {
  if (!el || el.nodeType !== 1 || !el.hasAttribute(attr)) return "";
  const cur = el.getAttribute(attr) || "";
  const store = ATTR_STATE.get(el);
  const entry = store ? store[attr] : undefined;
  if (entry && (cur === entry.last || cur === entry.orig)) {
    return entry.orig;
  }
  return canonicalizeSource(cur);
}

export function setTranslatableAttr(el, attr, zhValue) {
  if (!el || el.nodeType !== 1) return;
  const orig = canonicalizeSource(zhValue == null ? "" : String(zhValue));
  if (!orig) {
    const store = ATTR_STATE.get(el);
    if (store) delete store[attr];
    el.removeAttribute(attr);
    return;
  }
  let store = ATTR_STATE.get(el);
  if (!store) {
    store = {};
    ATTR_STATE.set(el, store);
  }
  const rendered = t(orig, currentLang);
  store[attr] = { orig, last: rendered };
  if (el.getAttribute(attr) !== rendered) {
    const prev = isApplyingDom;
    isApplyingDom = true;
    try {
      el.setAttribute(attr, rendered);
    } finally {
      isApplyingDom = prev;
    }
  }
}

function processTextNode(node, lang) {
  if (!node || node.nodeType !== 3) return;
  if (isInsideSkippedText(node)) return;
  const val = node.nodeValue;
  if (!val || !val.trim()) return;

  let st = TEXT_STATE.get(node);
  if (!st) {
    if (!HAS_CJK.test(val)) return;
    const orig = canonicalizeSource(val);
    st = { orig, last: val };
    TEXT_STATE.set(node, st);
  } else if (val !== st.last && val !== st.orig) {
    // External JS updated the text node content
    st.orig = canonicalizeSource(val);
    st.last = val;
  }

  const target = lang === "zh-CN" ? st.orig : t(st.orig, lang);
  st.last = target;
  if (target !== node.nodeValue) {
    node.nodeValue = target;
  }
}

function processElementAttrs(el, lang) {
  if (!el || el.nodeType !== 1 || isSkippedAttrElement(el)) return;
  let store = ATTR_STATE.get(el);
  for (let i = 0; i < TRANSLATED_ATTRS.length; i++) {
    const attr = TRANSLATED_ATTRS[i];
    if (!el.hasAttribute(attr)) {
      if (store && store[attr]) delete store[attr];
      continue;
    }
    const cur = el.getAttribute(attr) || "";
    if (!cur.trim()) continue;
    let entry = store ? store[attr] : undefined;
    if (!entry) {
      if (!HAS_CJK.test(cur)) continue;
      if (!store) {
        store = {};
        ATTR_STATE.set(el, store);
      }
      entry = { orig: canonicalizeSource(cur), last: cur };
      store[attr] = entry;
    } else if (cur !== entry.last && cur !== entry.orig) {
      entry.orig = canonicalizeSource(cur);
      entry.last = cur;
    }
    const target = lang === "zh-CN" ? entry.orig : t(entry.orig, lang);
    entry.last = target;
    if (target !== cur) {
      el.setAttribute(attr, target);
    }
  }
}

export function translateDom(root = document.body, lang = currentLang) {
  if (!root) return;
  const l = normalizeLanguage(lang);
  const prev = isApplyingDom;
  isApplyingDom = true;
  try {
    if (root.nodeType === 1) {
      if (isSkippedAttrElement(root)) return;
      processElementAttrs(root, l);
    }
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
    let cur = walker.nextNode();
    while (cur) {
      if (cur.nodeType === 1) {
        if (!isSkippedAttrElement(cur)) {
          processElementAttrs(cur, l);
        }
      } else if (cur.nodeType === 3) {
        processTextNode(cur, l);
      }
      cur = walker.nextNode();
    }
  } finally {
    isApplyingDom = prev;
  }
}

const observedRoots = new Set();
const observerMap = new WeakMap();

function ensureObserverForRoot(root) {
  if (!root || typeof MutationObserver === "undefined") return;
  let rec = observerMap.get(root);
  if (currentLang === "zh-CN") {
    if (rec && rec.active) {
      rec.observer.disconnect();
      rec.active = false;
    }
    return;
  }
  if (!rec) {
    const pendingNodes = new Set();
    let scheduled = false;
    const flush = () => {
      scheduled = false;
      if (currentLang === "zh-CN") {
        pendingNodes.clear();
        return;
      }
      const batch = Array.from(pendingNodes);
      pendingNodes.clear();
      const prev = isApplyingDom;
      isApplyingDom = true;
      try {
        for (let i = 0; i < batch.length; i++) {
          const n = batch[i];
          if (!n || !n.isConnected) continue;
          if (n.nodeType === 3) {
            processTextNode(n, currentLang);
          } else if (n.nodeType === 1) {
            translateDom(n, currentLang);
          }
        }
      } finally {
        isApplyingDom = prev;
      }
    };
    const schedule = (node) => {
      if (!node) return;
      if (node.nodeType === 3 && isInsideSkippedText(node)) return;
      if (node.nodeType === 1 && isSkippedAttrElement(node)) return;
      pendingNodes.add(node);
      if (!scheduled) {
        scheduled = true;
        queueMicrotask(flush);
      }
    };
    const observer = new MutationObserver((mutations) => {
      if (isApplyingDom || currentLang === "zh-CN") return;
      for (let i = 0; i < mutations.length; i++) {
        const m = mutations[i];
        if (m.type === "characterData") {
          schedule(m.target);
        } else if (m.type === "attributes") {
          schedule(m.target);
        } else if (m.type === "childList" && m.addedNodes.length) {
          for (let j = 0; j < m.addedNodes.length; j++) {
            schedule(m.addedNodes[j]);
          }
        }
      }
    });
    rec = { observer, active: false };
    observerMap.set(root, rec);
  }
  if (!rec.active) {
    rec.observer.observe(root, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: TRANSLATED_ATTRS,
    });
    rec.active = true;
  }
}

export function installDomTranslator(root = document.body) {
  if (!root) return;
  observedRoots.add(root);
  translateDom(root, currentLang);
  ensureObserverForRoot(root);
}

export function setLanguage(rawLang) {
  const next = normalizeLanguage(rawLang);
  const changed = next !== currentLang;
  currentLang = next;
  if (typeof document !== "undefined" && document.documentElement) {
    document.documentElement.lang = next;
  }
  for (const root of observedRoots) {
    if (root && root.isConnected) {
      translateDom(root, next);
      ensureObserverForRoot(root);
    }
  }
  if (changed) {
    for (const fn of listeners) {
      try {
        fn(next);
      } catch (_) {}
    }
  }
  return next;
}

export function populateLanguageSelect(selectEl, lang = currentLang) {
  if (!selectEl) return;
  if (!selectEl.options.length) {
    for (const item of SUPPORTED_LANGUAGES) {
      const opt = document.createElement("option");
      opt.value = item.code;
      opt.textContent = item.label;
      selectEl.appendChild(opt);
    }
  }
  selectEl.value = normalizeLanguage(lang);
}
