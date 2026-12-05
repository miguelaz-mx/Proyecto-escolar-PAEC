(function (global) {
    'use strict';

    var DEFAULTS = {
        pageWidth: 480,
        pageHeight: 680,
        maxScale: 1.45,
        autoLift: 0.34,   
        dragLift: 0.12,   
        peekX: 46,
        peekY: 40,
        edgeBand: 0.22,   
        cornerY: 0.26,   
        dragSlop: 6
    };

    /* utils */

    function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
    function lerp(a, b, t) { return a + (b - a) * t; }
    function smooth(t) { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); }
    function f2(n) { return Math.round(n * 100) / 100; }
    function f3(n) { return Math.round(n * 1000) / 1000; }
    function f5(n) { return Math.round(n * 100000) / 100000; }
    function div(cls) { var d = document.createElement('div'); if (cls) d.className = cls; return d; }
    function assign(t) {
        for (var i = 1; i < arguments.length; i++) {
            var s = arguments[i];
            if (s) for (var k in s) if (Object.prototype.hasOwnProperty.call(s, k)) t[k] = s[k];
        }
        return t;
    }
    function polyStr(pts) {
        var s = 'polygon(';
        for (var i = 0; i < pts.length; i++) {
            if (i) s += ',';
            s += f2(pts[i][0]) + 'px ' + f2(pts[i][1]) + 'px';
        }
        return s + ')';
    }
    function setInert(el, on) { if (on) el.setAttribute('inert', ''); else el.removeAttribute('inert'); }
    function isHard(el) { return !!el && el.getAttribute('data-density') === 'hard'; }

    /* Matrices afines 2D con el mismo orden que CSS matrix(a,b,c,d,e,f) */
    var Mx = {
        mul: function (m, n) { // m ∘ n  (aplica n primero)
            return [
                m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
                m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
                m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]
            ];
        },
        inv: function (m) {
            var det = m[0] * m[3] - m[1] * m[2];
            var a = m[3] / det, b = -m[1] / det, c = -m[2] / det, d = m[0] / det;
            return [a, b, c, d, -(a * m[4] + c * m[5]), -(b * m[4] + d * m[5])];
        },
        pt: function (m, p) { return [m[0] * p[0] + m[2] * p[1] + m[4], m[1] * p[0] + m[3] * p[1] + m[5]]; },
        tr: function (x, y) { return [1, 0, 0, 1, x, y]; },
        // Reflexión respecto a la recta que pasa por `mid` con normal unitaria `n`
        reflect: function (mid, n) {
            var k = 2 * (mid[0] * n[0] + mid[1] * n[1]);
            return [1 - 2 * n[0] * n[0], -2 * n[0] * n[1], -2 * n[0] * n[1], 1 - 2 * n[1] * n[1], k * n[0], k * n[1]];
        },
        css: function (m) {
            return 'matrix(' + f5(m[0]) + ',' + f5(m[1]) + ',' + f5(m[2]) + ',' + f5(m[3]) + ',' + f3(m[4]) + ',' + f3(m[5]) + ')';
        }
    };

    // Recorta un polígono convexo por un semiplano. keepPositive: conserva s >= 0, s = (X - mid)·n
    function clipHalf(poly, mid, n, keepPositive) {
        var out = [], sg = keepPositive ? 1 : -1, len = poly.length;
        for (var i = 0; i < len; i++) {
            var a = poly[i], b = poly[(i + 1) % len];
            var da = ((a[0] - mid[0]) * n[0] + (a[1] - mid[1]) * n[1]) * sg;
            var db = ((b[0] - mid[0]) * n[0] + (b[1] - mid[1]) * n[1]) * sg;
            if (da >= 0) out.push(a);
            if ((da >= 0) !== (db >= 0)) {
                var t = da / (da - db);
                out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
            }
        }
        return out;
    }

    // Matriz que lleva el espacio local de un degradado  al libro
    function gradMatrix(mid, dir) {
        var px = -dir[1], py = dir[0];
        return [dir[0], dir[1], px, py, mid[0] - 2000 * px, mid[1] - 2000 * py];
    }

    /* carga de imágenes */

    function loadImage(img) {
        return new Promise(function (resolve) {
            var original = img.getAttribute('src') || '';
            var base = original.split('?')[0].split('/').pop();
            var list = [original, base, 'assets/images/' + base, 'images/' + base, 'img/' + base]
                .filter(function (s, i, a) { return s && a.indexOf(s) === i; });
            var idx = 0, finished = false;

            function done() {
                if (finished) return;
                finished = true;
                img.removeEventListener('load', onLoad);
                img.removeEventListener('error', onErr);
                resolve();
            }
            function onLoad() { done(); }
            function onErr() {
                idx++;
                if (idx < list.length) img.setAttribute('src', list[idx]);
                else { img.classList.add('mag-img-broken'); done(); }
            }
            img.addEventListener('load', onLoad);
            img.addEventListener('error', onErr);
            if (img.complete) {
                if (img.naturalWidth > 0) done(); else onErr();
            }
        });
    }

    /* clase */

    function MagazineFlip(container, options) {
        if (!(this instanceof MagazineFlip)) return new MagazineFlip(container, options);
        this.container = container;
        this.o = assign({}, DEFAULTS, options || {});
        this.W = this.o.pageWidth;
        this.H = this.o.pageHeight;
        this.cur = 0;
        this.mode = null;
        this.leaves = null;
        this.maxCur = 0;
        this.active = null;   
        this.drag = null;
        this.anim = null;
        this.pending = [];
        this.scale = 1;
        this.originX = 0;
        this.originY = 0;
        this.shift = 0;
        this._handlers = {};
        this._raf = 0;
        this._last = 0;
        this._destroyed = false;
        this._resizeQueued = false;
        this.reduce = !!(global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches);
        var self = this;
        this._tickBound = function (ts) { self._tick(ts); };
        this.ready = this._setup().then(function () { return self; });
    }

    var P = MagazineFlip.prototype;

    /* setup */

    P._setup = function () {
        var self = this;
        var root = document.documentElement;
        this.pages = Array.prototype.slice.call(this.container.children).filter(function (n) {
            return n.classList && n.classList.contains('page');
        });
        if (!this.pages.length) return Promise.reject(new Error('MagazineFlip: no hay elementos .page en el contenedor'));
        root.classList.add('mag-js');

        var imgs = Array.prototype.slice.call(this.container.querySelectorAll('img'));
        var fonts = (document.fonts && document.fonts.ready) ? document.fonts.ready : Promise.resolve();
        var wait = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };

        return Promise.race([Promise.all(imgs.map(loadImage)), wait(7000)])
            .then(function () { return Promise.race([fonts, wait(1200)]); })
            .then(function () {
                if (self._destroyed) return;
                self._buildDOM();
                self._evalMode(true);
                self._buildLeaves();
                self._bind();
                self._fit();
                self.render();
                root.classList.add('mag-ready');
                self._emit('ready');
                self._emitChange();
            });
    };

    P._buildDOM = function () {
        var W = this.W, H = this.H, self = this;
        var vp = div('mag-viewport');
        vp.tabIndex = 0;
        vp.setAttribute('role', 'group');
        vp.setAttribute('aria-roledescription', 'revista interactiva');
        vp.setAttribute('aria-label', 'Revista interactiva. Arrastra una página, haz clic en los bordes o usa las flechas del teclado.');
        var stage = div('mag-stage');
        stage.style.setProperty('--mag-w', W + 'px');
        stage.style.setProperty('--mag-h', H + 'px');
        var book = div('mag-book');
        stage.appendChild(book);
        vp.appendChild(stage);

        this.viewport = vp; this.stage = stage; this.book = book;

        this.blockL = div('mag-block mag-block--l');
        this.blockR = div('mag-block mag-block--r');
        book.appendChild(this.blockL);
        book.appendChild(this.blockR);

        function overlay(cls) {
            var o = div('mag-ov ' + cls), g = div('mag-ov-grad');
            o.appendChild(g); o._g = g; book.appendChild(o); return o;
        }
        this.ovUnder = overlay('mag-ov--under');
        this.ovFlap = overlay('mag-ov--flap');
        this.ovCast = div('mag-cast');
        this.ovCastPoly = div('mag-cast-poly');
        this.ovCast.appendChild(this.ovCastPoly);
        book.appendChild(this.ovCast);
        this.hsL = div('mag-hs mag-hs--l');
        this.hsR = div('mag-hs mag-hs--r');
        book.appendChild(this.hsL);
        book.appendChild(this.hsR);

        this._prepareInteractive();
        this.faces = []; this.blanks = [];
        this.pages.forEach(function (page) {
            var face = div('mag-face');
            face.appendChild(page);
            var shade = div('mag-shade');
            face.appendChild(shade);
            face._shade = shade;
            self.faces.push(face);

            var blank = div('mag-face mag-face--blank');
            blank.setAttribute('aria-hidden', 'true');
            blank.appendChild(div('mag-blank'));
            var bs = div('mag-shade');
            blank.appendChild(bs);
            blank._shade = bs;
            self.blanks.push(blank);
        });

        var endp = div('mag-face mag-face--endpaper');
        endp.setAttribute('aria-hidden', 'true');
        endp.appendChild(div('mag-endpaper'));
        var es = div('mag-shade');
        endp.appendChild(es);
        endp._shade = es;
        this.endpaper = endp;

        this.container.appendChild(vp);
    };

    // Los iframes de YouTube /shorts/ no se pueden incrustar y recargan al mover hojas:
    // se sustituyen por una tarjeta ligera que abre el video en YouTube.
    P._prepareInteractive = function () {
        var list = this.container.querySelectorAll('iframe');
        Array.prototype.forEach.call(list, function (f) {
            var src = f.getAttribute('src') || '';
            var m = src.match(/(?:shorts\/|embed\/|[?&]v=|youtu\.be\/)([\w-]{6,})/);
            if (!m) return;
            var id = m[1];
            f.removeAttribute('src');
            f.style.display = 'none';
            f.setAttribute('tabindex', '-1');
            f.setAttribute('aria-hidden', 'true');
            var a = document.createElement('a');
            a.className = 'mag-video';
            a.href = 'https://www.youtube.com/watch?v=' + id;
            a.target = '_blank';
            a.rel = 'noopener';
            a.setAttribute('aria-label', (f.getAttribute('title') || 'Video') + ' (se abre en YouTube)');
            a.style.backgroundImage = 'url(https://i.ytimg.com/vi/' + id + '/hqdefault.jpg)';
            a.innerHTML = '<span class="mag-video-play" aria-hidden="true"></span><span class="mag-video-label">Ver video en YouTube</span>';
            f.parentNode.insertBefore(a, f.nextSibling);
        });
    };

    /* modo / hojas */

    // Decide modo doble / una página con histéresis. Devuelve true si cambia.
    P._evalMode = function (first) {
        var cw = this.container.clientWidth, ch = this.container.clientHeight;
        if (!cw || !ch) { if (first) this.mode = 'double'; return false; }
        var ratio = cw / ch, m = this.mode;
        if (!m) m = (cw >= 720 && ratio >= 1.1) ? 'double' : 'single';
        else if (m === 'double' && (cw < 640 || ratio < 1.0)) m = 'single';
        else if (m === 'single' && cw >= 760 && ratio >= 1.2) m = 'double';
        if (first) { this.mode = m; return false; }
        if (m !== this.mode) { this._newMode = m; return true; }
        return false;
    };

    P._buildLeaves = function () {
        var self = this, n = this.pages.length;
        if (this.leaves) this.leaves.forEach(function (l) {
            if (l.wrap && l.wrap.parentNode) l.wrap.parentNode.removeChild(l.wrap);
        });
        this.faces.concat(this.blanks, [this.endpaper]).forEach(function (f) {
            f.removeAttribute('style');
            f.removeAttribute('inert');
            f._shade.removeAttribute('style');
            f.classList.remove('is-left', 'is-right');
            self.book.appendChild(f);
        });
        this.leaves = [];
        var i, k;
        if (this.mode === 'double') {
            for (i = 0; i < n; i += 2) {
                k = this.leaves.length;
                if (i + 1 < n) this._mkLeaf(k, this.faces[i], this.faces[i + 1], i, i + 1);
                else if (isHard(this.pages[i])) this._mkLeaf(k, this.endpaper, this.faces[i], -1, i);   // tapa trasera: libro cerrado al final
                else this._mkLeaf(k, this.faces[i], null, i, -1);
            }
        } else {
            for (i = 0; i < n; i++) this._mkLeaf(i, this.faces[i], this.blanks[i], i, -1);
        }
        var count = 0;
        this.leaves.forEach(function (l) { if (l.flippable) count++; });
        this.maxCur = count;
        this.stage.classList.toggle('is-single', this.mode === 'single');
    };

    P._mkLeaf = function (k, A, B, pa, pb) {
        var n = this.pages.length;
        var hard = (pa >= 0 && isHard(this.pages[pa])) || (pb >= 0 && isHard(this.pages[pb]));
        var leaf = {
            k: k, a: A, b: B, pa: pa, pb: pb, hard: hard, wrap: null,
            flippable: !!B && !(this.mode === 'single' && k === n - 1)
        };
        A.classList.add('is-right');
        if (B) B.classList.add('is-left');
        if (hard) {
            var w = div('mag-hard');
            w.appendChild(A);
            if (B) w.appendChild(B);
            this.book.appendChild(w);
            leaf.wrap = w;
        }
        this.leaves.push(leaf);
    };

    // Índice de la hoja/estado (spread) que muestra una página real
    P._spreadOfPage = function (idx) {
        for (var k = 0; k < this.leaves.length; k++) {
            if (this.leaves[k].pa === idx) return k;
            if (this.leaves[k].pb === idx) return k + 1;
        }
        return 0;
    };

    P._refPage = function () {
        var L = this.leaves, c = this.cur;
        if (c >= 1 && L[c - 1] && L[c - 1].pb >= 0) return L[c - 1].pb;
        if (L[c] && L[c].pa >= 0) return L[c].pa;
        return 0;
    };

    P._shiftTarget = function (c) {
        if (this.mode === 'single') return 0;
        var N = this.leaves.length, last = this.leaves[N - 1];
        if (c === 0) return -this.W / 2;
        if (c === N && last && last.b) return this.W / 2;
        return 0;
    };

    P._shiftFor = function (act, u) {
        var c0 = act.dir > 0 ? act.k : act.k + 1;
        var c1 = act.dir > 0 ? act.k + 1 : act.k;
        return lerp(this._shiftTarget(c0), this._shiftTarget(c1), smooth(u));
    };

    P.canFlip = function (dir) { return dir > 0 ? this.cur < this.maxCur : this.cur > 0; };

    /* medición */

    P._fit = function () {
        var cw = this.container.clientWidth, ch = this.container.clientHeight;
        if (!cw || !ch) return;
        var W = this.W, H = this.H, single = this.mode === 'single';
        var winW = single ? W : 2 * W;
        var mx = clamp(cw * 0.03, 10, 36), my = clamp(ch * 0.04, 8, 30);
        var s = Math.min((cw - 2 * mx) / winW, (ch - 2 * my) / H);
        s = clamp(s, 0.18, this.o.maxScale);
        this.scale = s;
        this.originX = cw / 2 - s * (single ? 1.5 * W : W);
        this.originY = (ch - s * H) / 2;
        this.stage.style.clipPath = single
            ? 'polygon(' + W + 'px -40px,' + (2 * W + 100) + 'px -40px,' + (2 * W + 100) + 'px ' + (H + 140) + 'px,' + W + 'px ' + (H + 140) + 'px)'
            : 'none';
        this._applyTransform();
    };

    P._applyTransform = function () {
        this.stage.style.transform =
            'translate(' + f2(this.originX) + 'px,' + f2(this.originY) + 'px) scale(' + f5(this.scale) +
            ') translate(' + f2(this.shift) + 'px,0px)';
    };

    P._toBook = function (cx, cy) {
        var r = this.viewport.getBoundingClientRect(), s = this.scale;
        return [(cx - r.left - this.originX) / s - this.shift, (cy - r.top - this.originY) / s];
    };

    P._queueResize = function () {
        var self = this;
        if (this._resizeQueued) return;
        this._resizeQueued = true;
        requestAnimationFrame(function () { self._resizeQueued = false; self._onResize(); });
    };

    P._onResize = function () {
        if (this._destroyed) return;
        var cw = this.container.clientWidth, ch = this.container.clientHeight;
        if (!cw || !ch) return;
        if (this._evalMode(false)) {
            this._settleNow();
            var idx = this._refPage();   
            this.mode = this._newMode;
            this._buildLeaves();
            this.cur = clamp(this.mode === 'double' ? this._spreadOfPage(idx) : idx, 0, this.maxCur);
            this._emitChange();
        }
        this._fit();
        this.render();
    };

    /* render */

    P.render = function () {
        if (!this.leaves) return;
        var N = this.leaves.length, act = this.active, i, leaf;
        for (i = 0; i < N; i++) {
            if (act && act.k === i) continue;
            leaf = this.leaves[i];
            var flipped = i < this.cur;
            var visible = flipped ? i >= this.cur - 2 : i <= this.cur + 1;
            this._placeStatic(leaf, flipped, visible);
        }
        if (act) this._placeActive(act); else this._hideOv();

        this.shift = act ? this._shiftFor(act, act.kind === 'peek' ? 0 : act.u) : this._shiftTarget(this.cur);
        this._applyTransform();
        this._updateBlocks(act);
    };

    P._placeStatic = function (leaf, flipped, visible) {
        var W = this.W, N = this.leaves.length;
        var z = flipped ? 10 + leaf.k : 10 + (N - leaf.k);
        if (leaf.hard) {
            var w = leaf.wrap;
            w.style.display = visible ? 'block' : 'none';
            setInert(w, !(flipped ? leaf.k === this.cur - 1 : leaf.k === this.cur));
            if (!visible) return;
            w.style.zIndex = z;
            w.style.transform = flipped ? 'rotateY(-180deg)' : 'rotateY(0deg)';
            leaf.a._shade.style.opacity = 0;
            if (leaf.b) leaf.b._shade.style.opacity = 0;
            return;
        }
        var home = flipped ? leaf.b : leaf.a, other = flipped ? leaf.a : leaf.b;
        if (other) other.style.display = 'none';
        if (!home) return;
        setInert(home, !(flipped ? leaf.k === this.cur - 1 : leaf.k === this.cur));
        if (!visible) { home.style.display = 'none'; return; }
        home.style.display = 'block';
        home.style.zIndex = z;
        home.style.transform = 'translate(' + (flipped ? 0 : W) + 'px,0px)';
        home.style.clipPath = 'none';
    };

    P._placeActive = function (act) {
        var leaf = this.leaves[act.k];
        if (!leaf) return;
        if (leaf.wrap) setInert(leaf.wrap, true);
        else { setInert(leaf.a, true); if (leaf.b) setInert(leaf.b, true); }
        if (leaf.hard) this._placeHard(leaf, act); else this._placeSoft(leaf, act);
    };

    P._hideOv = function () {
        this.ovUnder.style.display = 'none';
        this.ovFlap.style.display = 'none';
        this.ovCast.style.display = 'none';
        this.hsL.style.display = 'none';
        this.hsR.style.display = 'none';
    };

    /* hojas duras: rotación rígida 3D */

    P._placeHard = function (leaf, act) {
        var W = this.W;
        var phi = act.kind === 'peek' ? act.amt * 0.075 : clamp(act.u, 0, 1) * Math.PI;
        var phiT = act.dir > 0 ? phi : Math.PI - phi;
        var w = leaf.wrap;
        w.style.display = 'block';
        w.style.zIndex = 80;
        w.style.transform = 'rotateY(' + f5(-phiT) + 'rad)';
        this.ovUnder.style.display = 'none';
        this.ovFlap.style.display = 'none';
        this.ovCast.style.display = 'none';

        var s = Math.sin(phiT), dark = f3(Math.pow(s, 1.2) * 0.3);
        leaf.a._shade.style.opacity = dark;
        if (leaf.b) leaf.b._shade.style.opacity = dark;

        var c = Math.cos(phiT), sw = W * 0.46;
        var edgeR = W + W * Math.max(0, c);   
        var edgeL = W + W * Math.min(0, c);   
        var op = f3(Math.pow(s, 0.9) * 0.95);
        this.hsR.style.display = 'block';
        this.hsR.style.left = f2(edgeR) + 'px';
        this.hsR.style.opacity = op;
        this.hsL.style.display = 'block';
        this.hsL.style.left = f2(edgeL - sw) + 'px';
        this.hsL.style.opacity = op;
    };

    /* hojas blandas: doblez geométrico */

    P._clampP = function (C0, P) {
        var W = this.W, H = this.H, S = [[W, 0], [W, H]];
        for (var it = 0; it < 3; it++) {
            for (var i = 0; i < 2; i++) {
                var s = S[i];
                var r = Math.hypot(C0[0] - s[0], C0[1] - s[1]) * 0.9999;
                var dx = P[0] - s[0], dy = P[1] - s[1], d = Math.hypot(dx, dy);
                if (d > r) P = [s[0] + dx * r / d, s[1] + dy * r / d];
            }
        }
        return P;
    };

    P._pointP = function (a) {
        var C0 = a.C0, px, py;
        if (a.kind === 'peek') {
            px = C0[0] - a.dir * this.o.peekX * a.amt;
            py = C0[1] + a.liftSign * this.o.peekY * a.amt;
        } else {
            var u = clamp(a.u, 0, 1), e = a.offScale, o = (1 - u) * (1 - u);
            px = lerp(C0[0], a.Ps[0], u) + a.off[0] * o * e;
            py = C0[1] + a.liftSign * a.liftAmp * Math.sin(Math.PI * u) + (a.dy + a.off[1] * o) * e;
        }
        return this._clampP(C0, [px, py]);
    };

    P._fold = function (a, homeX) {
        var W = this.W, H = this.H, C0 = a.C0, Pp = this._pointP(a);
        var dx = C0[0] - Pp[0], dy = C0[1] - Pp[1], d = Math.hypot(dx, dy);
        if (d < 0.8) return null;
        var n = [dx / d, dy / d], mid = [(C0[0] + Pp[0]) / 2, (C0[1] + Pp[1]) / 2];
        var rect = [[homeX, 0], [homeX + W, 0], [homeX + W, H], [homeX, H]];
        var rest = clipHalf(rect, mid, n, false);
        var exposed = clipHalf(rect, mid, n, true);
        var midE = [mid[0] - n[0] * 1.2, mid[1] - n[1] * 1.2];   
        var folded = clipHalf(rect, midE, n, true);
        var R = Mx.reflect(mid, n);
        var flapNatX = a.dir > 0 ? 0 : W;                          
        var SN = Mx.mul([-1, 0, 0, 1, 2 * W, 0], Mx.tr(flapNatX, 0));
        var F = Mx.mul(R, SN);
        var SNi = Mx.inv(SN);
        var flapWorld = [], flapLocal = [], maxDist = 0, i, p;
        for (i = 0; i < folded.length; i++) {
            p = folded[i];
            flapWorld.push(Mx.pt(R, p));
            flapLocal.push(Mx.pt(SNi, p));
            var dd = Math.abs((p[0] - mid[0]) * n[0] + (p[1] - mid[1]) * n[1]);
            if (dd > maxDist) maxDist = dd;
        }
        var restLocal = [];
        for (i = 0; i < rest.length; i++) restLocal.push([rest[i][0] - homeX, rest[i][1]]);
        return { n: n, mid: mid, d: d, exposed: exposed, restLocal: restLocal, F: F, flapWorld: flapWorld, flapLocal: flapLocal, maxDist: maxDist };
    };

    P._placeSoft = function (leaf, a) {
        var W = this.W, fwd = a.dir > 0, homeX = fwd ? W : 0;
        var rest = fwd ? leaf.a : leaf.b, flap = fwd ? leaf.b : leaf.a;
        rest.style.display = 'block';
        rest.style.zIndex = 60;
        rest.style.transform = 'translate(' + homeX + 'px,0px)';
        rest._shade.style.opacity = 0;
        flap._shade.style.opacity = 0;
        this.hsL.style.display = 'none';
        this.hsR.style.display = 'none';

        var g = this._fold(a, homeX);
        if (!g) {
            rest.style.clipPath = 'none';
            flap.style.display = 'none';
            this.ovUnder.style.display = 'none';
            this.ovFlap.style.display = 'none';
            this.ovCast.style.display = 'none';
            return;
        }

        if (g.restLocal.length >= 3) {
            rest.style.display = 'block';
            rest.style.clipPath = polyStr(g.restLocal);
        } else {
            rest.style.display = 'none';
        }

        flap.style.display = 'block';
        flap.style.zIndex = 70;
        flap.style.transform = Mx.css(g.F);
        flap.style.clipPath = polyStr(g.flapLocal);

        var sA = a.kind === 'peek' ? 0.7 * a.amt : Math.pow(Math.sin(Math.PI * clamp(a.u, 0, 1)), 0.6);
        var n = g.n, mid = g.mid, ov, i;

        // sombra sobre la página descubierta, pegada al pliegue
        ov = this.ovUnder;
        if (g.exposed.length >= 3) {
            ov.style.display = 'block';
            ov.style.clipPath = polyStr(g.exposed);
            ov.style.opacity = f3(sA);
            ov._g.style.width = f2(clamp(90 + g.d * 0.35, 90, 240)) + 'px';
            ov._g.style.transform = Mx.css(gradMatrix(mid, n));
        } else ov.style.display = 'none';

        // brillo / curvatura de la solapa
        ov = this.ovFlap;
        ov.style.display = 'block';
        ov.style.clipPath = polyStr(g.flapWorld);
        ov.style.opacity = f3(0.55 + 0.45 * sA);
        ov._g.style.width = f2(g.maxDist + 8) + 'px';
        ov._g.style.transform = Mx.css(gradMatrix(mid, [-n[0], -n[1]]));

        // sombra proyectada por la solapa (polígono difuminado en su caja mínima)
        var minX = 1e9, minY = 1e9, maxX = -1e9, maxY = -1e9, q;
        for (i = 0; i < g.flapWorld.length; i++) {
            q = g.flapWorld[i];
            if (q[0] < minX) minX = q[0]; if (q[0] > maxX) maxX = q[0];
            if (q[1] < minY) minY = q[1]; if (q[1] > maxY) maxY = q[1];
        }
        var pad = 30, ox = minX - pad, oy = minY - pad;
        var cast = this.ovCast;
        cast.style.display = 'block';
        cast.style.left = f2(ox) + 'px';
        cast.style.top = f2(oy) + 'px';
        cast.style.width = f2(maxX - minX + 2 * pad) + 'px';
        cast.style.height = f2(maxY - minY + 2 * pad) + 'px';
        cast.style.opacity = f3(0.55 * sA);
        var local = [];
        for (i = 0; i < g.flapWorld.length; i++) local.push([g.flapWorld[i][0] - ox + 5, g.flapWorld[i][1] - oy + 7]);
        this.ovCastPoly.style.clipPath = polyStr(local);
    };

    P._updateBlocks = function (act) {
        var N = this.leaves.length;
        var flipped = this.cur + (act && act.kind === 'flip' ? act.dir * clamp(act.u, 0, 1) : 0);
        var single = this.mode === 'single';
        var left = single ? 0 : clamp(flipped, 0, 1);
        var right = clamp(N - flipped, 0, 1);
        this.blockL.style.opacity = f3(left);
        this.blockR.style.opacity = f3(right);
        this.blockL.style.setProperty('--edge', f2(clamp(flipped, 0, N) / N * 7) + 'px');
        this.blockR.style.setProperty('--edge', f2(clamp(N - flipped, 0, N) / N * 7) + 'px');
    };

    /* interacción */

    P._bind = function () {
        var self = this, vp = this.viewport;
        this._h = {
            down: function (e) { self._onDown(e); },
            move: function (e) { self._onMove(e); },
            up: function (e) { self._onUp(e); },
            cancel: function (e) { self._onCancel(e); },
            leave: function (e) {
                if (e.pointerType === 'mouse' && !self.drag) { vp.classList.remove('is-hot'); self._setPeek(null); }
            },
            ctx: function (e) { if (self.drag) e.preventDefault(); },
            dragstart: function (e) { e.preventDefault(); }
        };
        vp.addEventListener('pointerdown', this._h.down);
        vp.addEventListener('pointermove', this._h.move);
        vp.addEventListener('pointerup', this._h.up);
        vp.addEventListener('pointercancel', this._h.cancel);
        vp.addEventListener('pointerleave', this._h.leave);
        vp.addEventListener('contextmenu', this._h.ctx);
        vp.addEventListener('dragstart', this._h.dragstart);

        this._h.resize = function () { self._queueResize(); };
        if (global.ResizeObserver) {
            this._ro = new ResizeObserver(this._h.resize);
            this._ro.observe(this.container);
        }
        global.addEventListener('resize', this._h.resize);
        global.addEventListener('orientationchange', this._h.resize);
    };

    // Zona bajo el puntero (coordenadas del libro)
    P._zoneAt = function (b) {
        var W = this.W, H = this.H;
        if (b[1] < 0 || b[1] > H) return null;
        var band = this.o.edgeBand * W, cy = this.o.cornerY * H, hot, corner, rel;
        if (this.mode === 'single') {
            if (b[0] < W || b[0] > 2 * W) return null;
            rel = b[0] - W;
            var wide = 0.3 * W;
            if (rel >= W - wide && this.canFlip(1)) {
                corner = b[1] <= cy ? 'top' : (b[1] >= H - cy ? 'bottom' : null);
                if (rel < W - band) corner = null;
                return { dir: 1, hot: true, corner: corner };
            }
            if (rel <= wide && this.canFlip(-1)) return { dir: -1, hot: true, corner: null };
            return { dir: 0, hot: false, corner: null };
        }
        if (b[0] >= W && b[0] <= 2 * W) {
            if (!this.canFlip(1)) return null;
            rel = b[0] - W;
            hot = rel >= W - band;
            corner = hot ? (b[1] <= cy ? 'top' : (b[1] >= H - cy ? 'bottom' : null)) : null;
            return { dir: 1, hot: hot, corner: corner };
        }
        if (b[0] >= 0 && b[0] < W) {
            if (!this.canFlip(-1)) return null;
            rel = W - b[0];
            hot = rel >= W - band;
            corner = hot ? (b[1] <= cy ? 'top' : (b[1] >= H - cy ? 'bottom' : null)) : null;
            return { dir: -1, hot: hot, corner: corner };
        }
        return null;
    };

    P._onDown = function (e) {
        if (!e.isPrimary || (e.pointerType === 'mouse' && e.button !== 0)) return;
        if (this.drag || this.anim) return;
        if (e.target && e.target.closest && e.target.closest('a, button, input, select, textarea, iframe, label, [data-no-flip]')) return;
        var b = this._toBook(e.clientX, e.clientY);
        var z = this._zoneAt(b);
        if (!z) return;
        this.drag = {
            id: e.pointerId, x0: e.clientX, y0: e.clientY, b0: b, t0: e.timeStamp,
            started: false, dead: false, dir: z.dir, zone: z, shift0: this.shift,
            samples: [[e.timeStamp, e.clientX]]
        };
        try { this.viewport.setPointerCapture(e.pointerId); } catch (err) { /* noop */ }
        this.viewport.classList.add('is-down');
    };

    P._onMove = function (e) {
        var d = this.drag;
        if (!d) { this._hover(e); return; }
        if (e.pointerId !== d.id || d.dead) return;
        d.samples.push([e.timeStamp, e.clientX]);
        if (d.samples.length > 14) d.samples.shift();
        var dx = e.clientX - d.x0, dy = e.clientY - d.y0;

        if (!d.started) {
            var slop = this.o.dragSlop;
            if (Math.hypot(dx, dy) < slop) return;
            if (Math.abs(dx) < slop * 0.8) {          // movimiento casi vertical: esperar o descartar
                if (Math.hypot(dx, dy) > slop * 5) d.dead = true;
                return;
            }
            var dir = (this.mode === 'single' || !d.dir) ? (dx < 0 ? 1 : -1) : d.dir;
            if ((dir > 0 && dx > 0) || (dir < 0 && dx < 0)) { d.dead = true; return; }   // sentido contrario
            if (!this.canFlip(dir)) { d.dead = true; return; }
            if (!this._startDrag(d, dir)) return;
        }
        this._dragUpdate(e);
        this._requestRender();
    };

    P._startDrag = function (d, dir) {
        var W = this.W, H = this.H, b0 = d.b0, C0, g = 1, off = [0, 0];
        var leaf = this.leaves[dir > 0 ? this.cur : this.cur - 1];
        if (!leaf || !leaf.flippable) { d.dead = true; return false; }
        var snap = (d.zone && d.zone.corner && d.zone.dir === dir) ? d.zone.corner : null;
        var peek = (this.active && this.active.kind === 'peek') ? this.active : null;

        if (this.mode === 'double' || dir > 0) {
            var rel = clamp(dir > 0 ? b0[0] - W : W - b0[0], 0.24 * W, W - 6);
            C0 = [dir > 0 ? W + rel : W - rel, clamp(b0[1], 8, H - 8)];
            if (snap) C0 = [dir > 0 ? 2 * W - 6 : 6, snap === 'top' ? 6 : H - 6];
            if (this.mode === 'single') g = clamp(2 * rel / (rel + 0.05 * W), 1, 2);
        } else {
            // retroceso en una página: la hoja anterior entra desde fuera por la izquierda
            C0 = [8, clamp(b0[1], 8, H - 8)];
            g = (2 * W - 16) / (0.8 * W);
        }
        if (peek && snap && peek.corner === snap && peek.dir === dir) {
            var pp = this._pointP(peek);
            off = [pp[0] - C0[0], pp[1] - C0[1]];
        }
        this.active = null;
        var a = this._beginFlip(dir, C0, g);
        a.off = off;
        d.started = true;
        d.dir = dir;
        d.shift0 = this.shift;
        return true;
    };

    P._beginFlip = function (dir, C0, g) {
        var W = this.W, H = this.H, k = dir > 0 ? this.cur : this.cur - 1, leaf = this.leaves[k];
        var tilt = clamp(Math.abs(C0[1] - H / 2) / (H / 4), 0.35, 1);
        var a = {
            kind: 'flip', k: k, dir: dir, hard: leaf.hard, C0: C0, Ps: [2 * W - C0[0], C0[1]],
            u: 0, g: g || 1, tilt: tilt,
            liftSign: C0[1] >= H / 2 ? -1 : 1,
            liftAmp: this.o.dragLift * W * tilt, liftTarget: this.o.dragLift * W * tilt,
            off: [0, 0], dy: 0, offScale: 1
        };
        this.active = a;
        return a;
    };

    P._hardU = function (a, px) {
        var rho = Math.abs(a.C0[0] - this.W);
        var c = clamp(a.dir * (px - this.W) / rho, -1, 1);
        return Math.acos(c) / Math.PI;
    };

    P._dragUpdate = function (e) {
        var a = this.active, d = this.drag, s = this.scale;
        if (!a || a.kind !== 'flip') return;
        var dxs = (e.clientX - d.x0) / s, dys = (e.clientY - d.y0) / s;
        var span = a.Ps[0] - a.C0[0], u = a.u;
        for (var i = 0; i < 4; i++) {           // el libro se desplaza con la portada: resolver el bucle
            var sh = this._shiftFor(a, u) - d.shift0;
            var px = a.C0[0] + a.g * (dxs - sh);
            u = a.hard ? this._hardU(a, px) : clamp((px - a.C0[0]) / span, 0, 1);
        }
        a.u = u;
        a.dy = a.hard ? 0 : dys;
    };

    P._velocity = function (d) {
        var s = d.samples, n = s.length;
        if (n < 2) return 0;
        var last = s[n - 1], i = n - 2;
        while (i > 0 && last[0] - s[i][0] < 90) i--;
        var dt = last[0] - s[i][0];
        return dt < 8 ? 0 : (last[1] - s[i][1]) / dt * 1000;
    };

    P._onUp = function (e) {
        var d = this.drag;
        if (!d || e.pointerId !== d.id) return;
        this._endPointer(d, e.pointerId);
        if (d.dead) return;
        if (!d.started) { this._tap(d); return; }
        var a = this.active;
        if (!a || a.kind !== 'flip') return;
        var v = this._velocity(d) / this.scale;
        var span = a.Ps[0] - a.C0[0];
        var du = a.g * v / span;
        var commit = du > 0.8 ? true : (du < -0.8 ? false : a.u >= 0.5);
        this._release(commit, du);
    };

    P._onCancel = function (e) {
        var d = this.drag;
        if (!d || e.pointerId !== d.id) return;
        this._endPointer(d, e.pointerId);
        if (d.started && this.active && this.active.kind === 'flip') this._release(this.active.u >= 0.5, 0);
    };

    P._endPointer = function (d, id) {
        this.drag = null;
        this.viewport.classList.remove('is-down');
        try { this.viewport.releasePointerCapture(id); } catch (err) { /* noop */ }
    };

    P._tap = function (d) {
        if (this.active && this.active.kind === 'flip') return;
        var z = d.zone, H = this.H;
        if (!z || !z.hot || !z.dir) return;
        this._request(z.dir, d.b0[1] < H / 2 ? 'top' : 'bottom');
    };

    P._hover = function (e) {
        if (e.pointerType !== 'mouse' || this.anim) return;
        var z = this._zoneAt(this._toBook(e.clientX, e.clientY));
        this.viewport.classList.toggle('is-hot', !!(z && z.hot));
        var want = (!this.reduce && z && z.hot && z.corner && (z.dir > 0 || this.mode === 'double')) ? z : null;
        this._setPeek(want);
    };

    /* "Asomar" la esquina al pasar el ratón */
    P._setPeek = function (z) {
        var cur = (this.active && this.active.kind === 'peek') ? this.active : null;
        if (!z) { if (cur) { cur.target = 0; cur.next = null; this._requestRender(); } return; }
        var k = z.dir > 0 ? this.cur : this.cur - 1;
        if (cur && cur.k === k && cur.dir === z.dir && cur.corner === z.corner) { cur.target = 1; cur.next = null; this._requestRender(); return; }
        if (cur) { cur.target = 0; cur.next = z; this._requestRender(); return; }
        if (this.active) return;
        this._makePeek(z);
        this._requestRender();
    };

    P._makePeek = function (z) {
        var W = this.W, H = this.H, dir = z.dir, k = dir > 0 ? this.cur : this.cur - 1, leaf = this.leaves[k];
        if (!leaf || !leaf.flippable) return;
        var C0 = [dir > 0 ? 2 * W - 6 : 6, z.corner === 'top' ? 6 : H - 6];
        this.active = {
            kind: 'peek', k: k, dir: dir, hard: leaf.hard, C0: C0, Ps: [2 * W - C0[0], C0[1]],
            corner: z.corner, liftSign: z.corner === 'top' ? 1 : -1, amt: 0, target: 1, u: 0, next: null
        };
    };

    /* --------------------------------------------------------------- físicas */

    P._release = function (commit, du) {
        var a = this.active;
        a.liftTarget = this.o.autoLift * this.W * a.tilt;
        this.anim = {
            target: commit ? 1 : 0,
            v: clamp(du, -5, 5),
            omega: this.reduce ? 16 : (a.hard ? 7.4 : 9.6),
            zeta: this.reduce ? 1 : (a.hard ? 0.9 : 0.8)
        };
        this._emitChange();
        this._requestRender();
    };

    P._startAuto = function (dir, corner, fast) {
        var W = this.W, H = this.H;
        var C0 = [dir > 0 ? 2 * W - 6 : 6, corner === 'top' ? 6 : H - 6];
        var a = this._beginFlip(dir, C0, 1);
        a.liftAmp = a.liftTarget = this.o.autoLift * W * a.tilt;
        var k = fast ? 1.4 : 1;
        this.anim = {
            target: 1, v: 0,
            omega: (this.reduce ? 16 : (a.hard ? 7.4 : 9.6)) * k,
            zeta: this.reduce ? 1 : (a.hard ? 0.9 : 0.8)
        };
        this._requestRender();
    };

    P._stepAnim = function (dt) {
        var an = this.anim, a = this.active, u = a.u, v = an.v, rem = dt;
        while (rem > 1e-6) {
            var h = Math.min(rem, 1 / 120);
            var acc = -an.omega * an.omega * (u - an.target) - 2 * an.zeta * an.omega * v;
            v += acc * h;
            u += v * h;
            if (u > 1) { u = 1; v = -Math.abs(v) * 0.2; }       // la hoja cae sobre la pila: pequeño rebote
            else if (u < 0) { u = 0; v = Math.abs(v) * 0.2; }
            rem -= h;
        }
        an.v = v;
        a.u = u;
        if (Math.abs(u - an.target) < 0.0012 && Math.abs(v) < 0.02) {
            a.u = an.target;
            this._finish(an.target === 1);
            return true;
        }
        return false;
    };

    P._finish = function (commit) {
        var a = this.active;
        if (a && a.kind === 'flip' && commit) this.cur = clamp(this.cur + a.dir, 0, this.maxCur);
        this.active = null;
        this.anim = null;
        this.render();
        if (this.pending.length) {
            var dir = this.pending.shift();
            if (this.canFlip(dir)) this._startAuto(dir, 'bottom', true); else this.pending.length = 0;
        }
        this._emitChange();
    };

    // Resolver de inmediato cualquier gesto en curso (p. ej. al cambiar de modo)
    P._settleNow = function () {
        var a = this.active;
        if (a && a.kind === 'flip') {
            var commit = this.anim ? this.anim.target === 1 : a.u >= 0.5;
            this.cur = clamp(this.cur + (commit ? a.dir : 0), 0, this.maxCur);
        }
        this.active = null;
        this.anim = null;
        this.drag = null;
        this.pending.length = 0;
        this.viewport.classList.remove('is-down', 'is-hot');
    };

    P._requestRender = function () {
        if (!this._raf && !this._destroyed) this._raf = requestAnimationFrame(this._tickBound);
    };

    P._tick = function (ts) {
        this._raf = 0;
        if (this._destroyed) return;
        var dt = this._last ? Math.min(0.05, (ts - this._last) / 1000) : 1 / 60;
        this._last = ts;
        var again = false, a = this.active;

        if (a && a.kind === 'peek') {
            a.amt += (a.target - a.amt) * (1 - Math.exp(-dt * 14));
            if (Math.abs(a.target - a.amt) < 0.004) {
                a.amt = a.target;
                if (a.target === 0) {
                    var nx = a.next;
                    this.active = null;
                    if (nx && !this.drag) this._makePeek(nx);
                }
            }
            a = this.active;
            again = !!a && (a.amt !== a.target);
        } else if (a && a.kind === 'flip') {
            a.liftAmp += (a.liftTarget - a.liftAmp) * (1 - Math.exp(-dt * 9));
            if (this.anim) {
                a.offScale *= Math.exp(-dt / 0.14);
                this._stepAnim(dt);
                again = !!this.anim;
            }
        }
        if (this.active || this.leaves) this.render();
        if (again) this._requestRender(); else this._last = 0;
    };

    P._effectiveCur = function () {
        var c = this.cur, a = this.active;
        if (a && a.kind === 'flip' && this.anim && this.anim.target === 1) c += a.dir;
        for (var i = 0; i < this.pending.length; i++) c += this.pending[i];
        return c;
    };

    P._request = function (dir, corner, cap) {
        if (this.drag && this.drag.started) return false;
        var eff = this._effectiveCur();
        if (dir > 0 ? eff >= this.maxCur : eff <= 0) return false;
        var a = this.active;
        if (a && a.kind === 'peek') { this.active = null; a = null; }
        if (!a) {
            this._startAuto(dir, corner || 'bottom', false);
        } else if (this.anim) {
            if (a.dir === dir) {
                if (this.anim.target === 0) { this.anim.target = 1; this.pending.length = 0; }
                else if (this.pending.length < (cap || 4)) this.pending.push(dir);
            } else {
                if (this.anim.target === 1) { this.anim.target = 0; this.pending.length = 0; }
                else if (this.pending.length < (cap || 4)) this.pending.push(dir);
            }
            this._requestRender();
        } else return false;
        this._emitChange();
        return true;
    };

    P.next = function () { return this._request(1, 'bottom'); };
    P.prev = function () { return this._request(-1, 'bottom'); };
    P.first = function () { return this.goTo(0); };
    P.last = function () { return this.goTo(this.maxCur); };

    P.goTo = function (spread) {
        var target = clamp(spread, 0, this.maxCur), diff = target - this._effectiveCur();
        if (!diff) return false;
        var dir = diff > 0 ? 1 : -1, n = Math.abs(diff);
        for (var i = 0; i < n; i++) if (!this._request(dir, 'bottom', 12)) break;
        return true;
    };

    P.info = function () {
        var n = this.pages.length, c = this.cur, eff = this._effectiveCur(), L = this.leaves, pages;
        if (this.mode === 'double') {
            var l = (c >= 1 && L[c - 1]) ? L[c - 1].pb : -1;
            var r = (c < L.length && L[c]) ? L[c].pa : -1;
            pages = [l >= 0 ? l + 1 : null, r >= 0 ? r + 1 : null];
        } else pages = [null, c + 1];
        return {
            mode: this.mode, spread: c, maxSpread: this.maxCur, pages: pages, pageCount: n,
            canPrev: eff > 0, canNext: eff < this.maxCur,
            progress: this.maxCur ? c / this.maxCur : 0, animating: !!this.active && this.active.kind === 'flip'
        };
    };

    P.on = function (ev, fn) { (this._handlers[ev] = this._handlers[ev] || []).push(fn); return this; };
    P.off = function (ev, fn) {
        var l = this._handlers[ev]; if (!l) return this;
        var i = l.indexOf(fn); if (i >= 0) l.splice(i, 1); return this;
    };
    P._emit = function (ev, data) {
        var l = this._handlers[ev]; if (!l) return;
        l.slice().forEach(function (fn) { try { fn(data); } catch (err) { if (global.console) console.error(err); } });
    };
    P._emitChange = function () { this._emit('change', this.info()); };

    P.destroy = function () {
        this._destroyed = true;
        if (this._ro) this._ro.disconnect();
        global.removeEventListener('resize', this._h.resize);
        global.removeEventListener('orientationchange', this._h.resize);
        if (this._raf) cancelAnimationFrame(this._raf);
        if (this.viewport && this.viewport.parentNode) this.viewport.parentNode.removeChild(this.viewport);
        document.documentElement.classList.remove('mag-js', 'mag-ready');
    };

    global.MagazineFlip = MagazineFlip;
})(window);
