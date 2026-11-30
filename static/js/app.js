// Глобальный объект приложения
const App = {
    azimuthCanvas: null,
    elevationCanvas: null,
    azCtx: null,
    elCtx: null,

    currentAz: 0,
    currentEl: 0,
    prevEl: 0,
    currentPol: 0,
    targetAz: 0,
    targetEl: 0,
    searchAz: 0,
    searchEl: 0,
    showSearchRange: false,

    satellites: [],
    selectedSatellite: null,     // выбранный в выпадающем списке
    committedSatellite: null,    // тот, для которого ушёл cmd,sat

    lockThreshold: null,

    mode: 'auto',

    // Референсные поправки (сессионные)
    refCorrections: null,
    referenceSatellite: null,
    refTheor: null,    // T_ref — теория референсного (по формуле)
    refActual: null,   // A_ref — факт, куда антенна встала на референсе

    placeLon: null,
    placeLat: null,

    init: function() {
        this.azimuthCanvas = document.getElementById('azimuthCanvas');
        this.elevationCanvas = document.getElementById('elevationCanvas');
        this.azCtx = this.azimuthCanvas.getContext('2d');
        this.elCtx = this.elevationCanvas.getContext('2d');

        this.initNavigation();
        this.initModeToggle();
        this.initStartup();

        drawAzimuth(0);
        drawElevation(0);

        loadSatellites();
        loadAntennaParams();
        loadLockThreshold();
        loadPlaceParams();

        // Обновить состояние кнопки референсного режима
        if (typeof updateRefModeButton === 'function') {
            updateRefModeButton();
        }

        setInterval(fetchTelemetry, 333);
        fetchTelemetry();
    },

    initNavigation: function() {
        const navBtns = document.querySelectorAll('.nav-btn');
        const pages = {
            index: document.getElementById('page-index'),
            params: document.getElementById('page-params')
        };

        navBtns.forEach(btn => {
            btn.addEventListener('click', function() {
                const page = this.dataset.page;
                navBtns.forEach(b => b.classList.remove('active'));
                this.classList.add('active');
                Object.keys(pages).forEach(key => {
                    pages[key].classList.toggle('hidden', key !== page);
                });
            });
        });
    },

    initModeToggle: function() {
        const buttons = document.querySelectorAll('#modeToggle .btn');
        const autoMode = document.getElementById('autoMode');
        const manualMode = document.getElementById('manualMode');
        const referenceMode = document.getElementById('referenceMode');

        buttons.forEach(btn => {
            btn.addEventListener('click', function() {
                const mode = this.dataset.mode;

                // Проверка доступа к референсному режиму
                if (mode === 'reference' && !App.refCorrections) {
                    alert('Референсный режим недоступен.\n\nСначала выполните автоматическое наведение на спутник — система вычислит поправки, и режим станет доступен.');
                    return;
                }

                buttons.forEach(b => b.classList.remove('active'));
                this.classList.add('active');
                App.mode = mode;

                autoMode.classList.add('hidden');
                manualMode.classList.add('hidden');
                referenceMode.classList.add('hidden');

                if (mode === 'auto') {
                    autoMode.classList.remove('hidden');
                } else if (mode === 'manual') {
                    manualMode.classList.remove('hidden');
                } else if (mode === 'reference') {
                    referenceMode.classList.remove('hidden');
                    if (typeof updateCorrectionsDisplay === 'function') {
                        updateCorrectionsDisplay();
                    }
                }
            });
        });
    },

    initStartup: function() {
        // Если на сервере уже есть сохранённые значения — предзаполняем поля
        fetch('/api/place_params')
            .then(r => r.ok ? r.json() : null)
            .then(data => {
                if (!data) return;
                if (data.lon !== undefined)     document.getElementById('startup_lon').value     = data.lon;
                if (data.lat !== undefined)     document.getElementById('startup_lat').value     = data.lat;
                if (data.heading !== undefined) document.getElementById('startup_heading').value = data.heading;
            })
            .catch(() => {});
    }
};

document.addEventListener('DOMContentLoaded', () => App.init());

// ===== Стартовое окно =====

async function applyStartupSettings() {
    const lonEl = document.getElementById('startup_lon');
    const latEl = document.getElementById('startup_lat');
    const hdEl  = document.getElementById('startup_heading');
    const errEl = document.getElementById('startupError');
    const btn   = document.getElementById('startupApplyBtn');

    const lon = parseFloat(lonEl.value);
    const lat = parseFloat(latEl.value);
    const heading = parseFloat(hdEl.value);

    errEl.style.display = 'none';
    errEl.textContent = '';

    if (isNaN(lon) || lon < -180 || lon > 180) {
        errEl.textContent = 'Долгота должна быть числом в диапазоне −180…+180.';
        errEl.style.display = 'block';
        lonEl.focus();
        return;
    }
    if (isNaN(lat) || lat < -90 || lat > 90) {
        errEl.textContent = 'Широта должна быть числом в диапазоне −90…+90.';
        errEl.style.display = 'block';
        latEl.focus();
        return;
    }
    if (isNaN(heading)) {
        errEl.textContent = 'Введите числовое значение ориентации (курса).';
        errEl.style.display = 'block';
        hdEl.focus();
        return;
    }

    btn.disabled = true;
    btn.textContent = 'Отправка…';

    try {
        const resp = await fetch('/api/place_params', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ lon, lat, heading })
        });
        if (!resp.ok) {
            let msg = 'Ошибка сохранения на сервере (' + resp.status + ')';
            try { const j = await resp.json(); if (j.error) msg = j.error; } catch(e) {}
            throw new Error(msg);
        }

        // Синхронизируем поля на странице «Параметры»
        App.placeLon = lon;
        App.placeLat = lat;
        const pLon = document.getElementById('place_lon');
        const pLat = document.getElementById('place_lat');
        const pHd  = document.getElementById('place_heading');
        if (pLon) pLon.value = lon;
        if (pLat) pLat.value = lat;
        if (pHd)  pHd.value  = ((heading % 360) + 360) % 360;

        // Скрываем оверлей — интерфейс разблокирован
        const overlay = document.getElementById('startupOverlay');
        if (overlay) overlay.style.display = 'none';
    } catch (e) {
        errEl.textContent = 'Ошибка: ' + e.message;
        errEl.style.display = 'block';
        btn.disabled = false;
        btn.textContent = 'Начать работу';
    }
}