(function () {
    'use strict';

    var root = document.documentElement;

    function ready(fn) {
        if (document.readyState !== 'loading') fn();
        else document.addEventListener('DOMContentLoaded', fn);
    }

    function loadFonts() {
        try {
            var l = document.createElement('link');
            l.rel = 'stylesheet';
            l.href = 'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;800&family=Playfair+Display:ital,wght@0,500;0,700;0,800;1,500;1,700&display=swap';
            document.head.appendChild(l);
        } catch (e) { /* sin red: se usan las fuentes del sistema */ }
    }

    function pad(n) { return (n < 10 ? '0' : '') + n; }

    function labelFor(info) {
        var l = info.pages[0], r = info.pages[1], n = info.pageCount;
        if (info.mode === 'single') {
            if (r === 1) return 'Portada';
            if (r === n) return 'Contraportada';
            return 'Página ' + pad(r) + ' / ' + pad(n);
        }
        if (!l && r === 1) return 'Portada';
        if (r === n) return 'Página ' + pad(l) + ' · Contraportada';
        if (l && r) return 'Páginas ' + pad(l) + ' – ' + pad(r) + ' / ' + pad(n);
        return 'Página ' + pad(l || r) + ' / ' + pad(n);
    }

    ready(function () {
        loadFonts();

        var container = document.getElementById('bookContainer');
        var prevBtn = document.getElementById('previousButton');
        var nextBtn = document.getElementById('nextButton');
        var indicator = document.getElementById('pageIndicator');
        var fsBtn = document.getElementById('fullscreenButton');
        if (!container || typeof window.MagazineFlip !== 'function') return;

        var book;
        try {
            book = new window.MagazineFlip(container);
        } catch (err) {
            console.error(err);
            root.classList.remove('mag-js');
            root.classList.add('mag-failed');
            return;
        }

        book.ready.catch(function (err) {
            console.error(err);
            root.classList.remove('mag-js', 'mag-ready');
            root.classList.add('mag-failed');
        });

        if (indicator) indicator.setAttribute('aria-live', 'polite');

        book.on('change', function (info) {
            if (prevBtn) prevBtn.disabled = !info.canPrev;
            if (nextBtn) nextBtn.disabled = !info.canNext;
            if (indicator) indicator.textContent = labelFor(info);
            root.style.setProperty('--mag-progress', String(info.progress));
        });

        if (prevBtn) prevBtn.addEventListener('click', function () { book.prev(); });
        if (nextBtn) nextBtn.addEventListener('click', function () { book.next(); });

        // Teclado
        document.addEventListener('keydown', function (e) {
            if (e.altKey || e.ctrlKey || e.metaKey) return;
            var t = e.target, tag = t && t.tagName;
            if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (t && t.isContentEditable)) return;
            switch (e.key) {
                case 'ArrowRight': case 'PageDown': book.next(); break;
                case 'ArrowLeft': case 'PageUp': book.prev(); break;
                case 'Home': book.first(); break;
                case 'End': book.last(); break;
                default: return;
            }
            e.preventDefault();
        });

        function isFs() {
            return !!(document.fullscreenElement || document.webkitFullscreenElement) ||
                root.classList.contains('mag-pseudo-fs');
        }
        function syncFs() {
            var on = isFs();
            root.classList.toggle('mag-fs', on);
            if (fsBtn) {
                fsBtn.textContent = on ? 'Salir de pantalla completa' : 'Pantalla Completa';
                fsBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
            }
        }
        function enterFs() {
            var el = root, p;
            try {
                if (el.requestFullscreen) p = el.requestFullscreen();
                else if (el.webkitRequestFullscreen) p = el.webkitRequestFullscreen();
                else { root.classList.add('mag-pseudo-fs'); syncFs(); return; }
                if (p && p.catch) p.catch(function () { root.classList.add('mag-pseudo-fs'); syncFs(); });
            } catch (e) { root.classList.add('mag-pseudo-fs'); syncFs(); }
        }
        function exitFs() {
            root.classList.remove('mag-pseudo-fs');
            if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen();
            else if (document.webkitFullscreenElement && document.webkitExitFullscreen) document.webkitExitFullscreen();
            syncFs();
        }
        if (fsBtn) fsBtn.addEventListener('click', function () { if (isFs()) exitFs(); else enterFs(); });
        document.addEventListener('fullscreenchange', syncFs);
        document.addEventListener('webkitfullscreenchange', syncFs);
        document.addEventListener('keydown', function (e) {
            if (e.key === 'Escape' && root.classList.contains('mag-pseudo-fs')) exitFs();
        });

        window.magazine = book;
    });
})();