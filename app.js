(() => {
  const DATA = window.BASHTIL_MAP_DATA;
  const STORAGE_KEY = "bashtil_waste_admin_v1";
  const PIN_KEY = "bashtil_waste_admin_pin";
  const SVG_NS = "http://www.w3.org/2000/svg";

  // Application State
  const state = {
    selectedSectorId: null,
    selectedStreetId: null,
    filter: "all",
    showStreetNames: true,
    isAdmin: false,
    adminData: { sectors: {}, streets: {} },
    viewBox: { x: -560, y: -1120, w: 1120, h: 1840 },
    isPanning: false,
    panStart: null,
  };

  // DOM References
  const $ = (id) => document.getElementById(id);
  const svg = $("mapSvg");
  const tooltip = $("mapTooltip");

  // Status labels
  const STATUS_META = {
    active: { label: "نشط ومغطى", cls: "status-active" },
    followup: { label: "يحتاج متابعة", cls: "status-followup" },
    unassigned: { label: "غير معيّن", cls: "status-unassigned" },
  };

  // ---------- Persistence (GitHub Pages ./admin_data.json + localStorage + optional local /api/data) ----------
  async function loadAdminData() {
    // 1. Load published static admin_data.json (works on GitHub Pages for all visitors!)
    try {
      const pubRes = await fetch("./admin_data.json?v=" + Date.now(), { cache: "no-store" });
      if (pubRes.ok) {
        const pub = await pubRes.json();
        if (pub && (pub.sectors || pub.streets)) {
          state.adminData = {
            sectors: pub.sectors || {},
            streets: pub.streets || {},
          };
        }
      }
    } catch (_) {}

    // 2. Overlay any unsaved local browser edits (admin draft on this device)
    try {
      const local = localStorage.getItem(STORAGE_KEY);
      if (local) {
        const parsed = JSON.parse(local);
        state.adminData = {
          sectors: { ...state.adminData.sectors, ...(parsed.sectors || {}) },
          streets: { ...state.adminData.streets, ...(parsed.streets || {}) },
        };
      }
    } catch (_) {}

    // 3. If running locally via server.py, prefer live /api/data
    if (location.hostname === "127.0.0.1" || location.hostname === "localhost") {
      try {
        const res = await fetch("/api/data", { cache: "no-store" });
        if (res.ok) {
          const remote = await res.json();
          if (remote && (remote.sectors || remote.streets)) {
            state.adminData = {
              sectors: remote.sectors || {},
              streets: remote.streets || {},
            };
            localStorage.setItem(STORAGE_KEY, JSON.stringify(state.adminData));
          }
        }
      } catch (_) {}
    }
  }

  async function saveAdminData() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state.adminData));
    if (location.hostname === "127.0.0.1" || location.hostname === "localhost") {
      try {
        await fetch("/api/data", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(state.adminData),
        });
      } catch (_) {}
    }
  }

  // Publish admin_data.json directly to GitHub Pages repo via GitHub REST API
  async function publishToGitHub() {
    let defaultRepo = localStorage.getItem("bashtil_gh_repo") || "";
    if (!defaultRepo && location.hostname.endsWith(".github.io")) {
      const owner = location.hostname.replace(".github.io", "");
      const repo = location.pathname.split("/").filter(Boolean)[0] || "";
      if (owner && repo) defaultRepo = `${owner}/${repo}`;
    }
    const repoSlug = prompt("أدخل اسم المستودع على GitHub بصيغة (username/repo):", defaultRepo);
    if (!repoSlug || !repoSlug.includes("/")) return;
    localStorage.setItem("bashtil_gh_repo", repoSlug.trim());

    let token = localStorage.getItem("bashtil_gh_token") || "";
    if (!token) {
      token = prompt("أدخل GitHub Personal Access Token (صلاحية Contents: Read & Write) — يُحفظ على جهازك فقط:");
      if (!token) return;
      localStorage.setItem("bashtil_gh_token", token.trim());
    }

    const apiUrl = `https://api.github.com/repos/${repoSlug.trim()}/contents/admin_data.json`;
    showToast("جاري رفع البيانات إلى GitHub...");
    try {
      let sha = undefined;
      const getRes = await fetch(apiUrl, { headers: { Authorization: `Bearer ${token.trim()}`, Accept: "application/vnd.github+json" } });
      if (getRes.ok) {
        const meta = await getRes.json();
        sha = meta.sha;
      }
      const jsonStr = JSON.stringify(state.adminData, null, 2);
      const b64 = btoa(unescape(encodeURIComponent(jsonStr)));
      const putRes = await fetch(apiUrl, {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${token.trim()}`,
          Accept: "application/vnd.github+json",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          message: "تحديث بيانات مسؤولي قطاعات النظافة - بشتيل",
          content: b64,
          sha,
        }),
      });
      if (putRes.ok) {
        showToast("تم نشر التعديلات على GitHub بنجاح! ستظهر للجميع خلال دقيقة ✅");
      } else {
        const err = await putRes.json().catch(() => ({}));
        if (putRes.status === 401 || putRes.status === 403) localStorage.removeItem("bashtil_gh_token");
        alert(`تعذر النشر (${putRes.status}): ${err.message || "تحقق من اسم المستودع والتوكن"}`);
      }
    } catch (e) {
      alert("خطأ في الاتصال بـ GitHub: " + e.message);
    }
  }

  function getSectorAdmin(sectorId) {
    return state.adminData.sectors[sectorId] || {
      supervisor: "",
      phone: "",
      company: "",
      schedule: "",
      status: "unassigned",
      crew: "",
      notes: "",
    };
  }

  function showToast(msg) {
    const t = $("toast");
    t.textContent = msg;
    t.classList.remove("hidden");
    clearTimeout(t._timer);
    t._timer = setTimeout(() => t.classList.add("hidden"), 2800);
  }

  // ---------- SVG Helpers ----------
  function el(tag, attrs = {}, parent = null) {
    const node = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) {
      node.setAttribute(k, v);
    }
    if (parent) parent.appendChild(node);
    return node;
  }

  function ptsAttr(pts) {
    return pts.map((p) => `${p[0]},${p[1]}`).join(" ");
  }

  function pointAndAngle(pts, frac) {
    if (!pts || pts.length === 0) return { x: 0, y: 0, ang: 0, pxLen: 0 };
    if (pts.length === 1) return { x: pts[0][0], y: pts[0][1], ang: 0, pxLen: 0 };
    const dists = [0];
    for (let i = 1; i < pts.length; i++) {
      dists.push(dists[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    }
    const total = dists[dists.length - 1];
    if (total === 0) return { x: pts[0][0], y: pts[0][1], ang: 0, pxLen: 0 };
    const target = total * frac;
    for (let i = 1; i < dists.length; i++) {
      if (dists[i] >= target) {
        const seg = dists[i] - dists[i - 1];
        const t = seg > 0 ? (target - dists[i - 1]) / seg : 0;
        const x = pts[i - 1][0] + t * (pts[i][0] - pts[i - 1][0]);
        const y = pts[i - 1][1] + t * (pts[i][1] - pts[i - 1][1]);
        let ang = (Math.atan2(pts[i][1] - pts[i - 1][1], pts[i][0] - pts[i - 1][0]) * 180) / Math.PI;
        if (ang > 90) ang -= 180;
        else if (ang <= -90) ang += 180;
        if (ang > 72) ang -= 180;
        return { x, y, ang, pxLen: total };
      }
    }
    return { x: pts[0][0], y: pts[0][1], ang: 0, pxLen: total };
  }

  function shortLabel(name) {
    const clean = name.split("(")[0].trim();
    return clean.length > 26 ? clean.slice(0, 25) + "…" : clean;
  }

  // ---------- ViewBox & Smooth Camera ----------
  function applyViewBox() {
    const vb = state.viewBox;
    svg.setAttribute("viewBox", `${vb.x.toFixed(1)} ${vb.y.toFixed(1)} ${vb.w.toFixed(1)} ${vb.h.toFixed(1)}`);
    updateDynamicLabelScale();
  }

  function fitBBox(bbox, padRatio = 0.14, animate = true) {
    const rect = svg.getBoundingClientRect();
    const aspect = rect.width > 0 && rect.height > 0 ? rect.width / rect.height : 1.35;
    let [minX, minY, maxX, maxY] = bbox;
    const dx = Math.max(maxX - minX, 120);
    const dy = Math.max(maxY - minY, 120);
    minX -= dx * padRatio;
    maxX += dx * padRatio;
    minY -= dy * padRatio;
    maxY += dy * padRatio;
    let w = maxX - minX;
    let h = maxY - minY;
    if (w / h > aspect) {
      const targetH = w / aspect;
      minY -= (targetH - h) / 2;
      h = targetH;
    } else {
      const targetW = h * aspect;
      minX -= (targetW - w) / 2;
      w = targetW;
    }
    const target = { x: minX, y: minY, w, h };
    if (!animate) {
      state.viewBox = target;
      applyViewBox();
      return;
    }
    const start = { ...state.viewBox };
    const t0 = performance.now();
    const dur = 360;
    function step(now) {
      const p = Math.min(1, (now - t0) / dur);
      const ease = 1 - Math.pow(1 - p, 3);
      state.viewBox = {
        x: start.x + (target.x - start.x) * ease,
        y: start.y + (target.y - start.y) * ease,
        w: start.w + (target.w - start.w) * ease,
        h: start.h + (target.h - start.h) * ease,
      };
      applyViewBox();
      if (p < 1) requestAnimationFrame(step);
    }
    requestAnimationFrame(step);
  }

  function updateDynamicLabelScale() {
    const rect = svg.getBoundingClientRect();
    if (!rect.width) return;
    const worldPerPx = state.viewBox.w / rect.width;
    // Scale all pill labels consistently in screen pixels regardless of zoom
    document.querySelectorAll("[data-fixed-scale]").forEach((g) => {
      const cx = g.getAttribute("data-cx");
      const cy = g.getAttribute("data-cy");
      const rot = g.getAttribute("data-rot") || "0";
      g.setAttribute("transform", `translate(${cx},${cy}) rotate(${rot}) scale(${worldPerPx.toFixed(4)})`);
    });
  }

  // ---------- Static Base Layers ----------
  function renderBaseLayers() {
    const layerWater = $("layerWater");
    const layerRail = $("layerRail");
    const layerBg = $("layerBgRoads");
    const layerMain = $("layerMainArteries");
    const layerLabels = $("layerLabels");

    DATA.waterways.forEach((pts) => {
      el("polyline", { points: ptsAttr(pts), fill: "none", stroke: "#60A5FA", "stroke-width": 9, opacity: 0.65 }, layerWater);
    });

    DATA.railways.forEach((pts) => {
      el("polyline", { points: ptsAttr(pts), fill: "none", stroke: "#334155", "stroke-width": 6 }, layerRail);
      el("polyline", { points: ptsAttr(pts), fill: "none", stroke: "#FFFFFF", "stroke-width": 3.5, "stroke-dasharray": "9 9" }, layerRail);
    });

    DATA.bg_roads.forEach((r) => {
      if (r.tier === "major") {
        el("polyline", { points: ptsAttr(r.pts), fill: "none", stroke: "#FFFFFF", "stroke-width": 12, "stroke-linecap": "round" }, layerBg);
        el("polyline", { points: ptsAttr(r.pts), fill: "none", stroke: "#94A3B8", "stroke-width": 8, "stroke-linecap": "round" }, layerBg);
      } else if (r.tier === "secondary") {
        el("polyline", { points: ptsAttr(r.pts), fill: "none", stroke: "#FFFFFF", "stroke-width": 10, "stroke-linecap": "round" }, layerBg);
        el("polyline", { points: ptsAttr(r.pts), fill: "none", stroke: "#CBD5E1", "stroke-width": 6, "stroke-linecap": "round" }, layerBg);
      } else {
        el("polyline", { points: ptsAttr(r.pts), fill: "none", stroke: "#CBD5E1", "stroke-width": 2.6, "stroke-linecap": "round", opacity: 0.75 }, layerBg);
      }
    });

    DATA.main_arteries.gameia.forEach((pts) => {
      el("polyline", { points: ptsAttr(pts), fill: "none", stroke: "#FFFFFF", "stroke-width": 13, "stroke-linecap": "round", "stroke-linejoin": "round" }, layerMain);
      el("polyline", { points: ptsAttr(pts), fill: "none", stroke: "#F59E0B", "stroke-width": 8.2, "stroke-linecap": "round", "stroke-linejoin": "round" }, layerMain);
    });

    DATA.main_arteries.gawhar.forEach((pts) => {
      el("polyline", { points: ptsAttr(pts), fill: "none", stroke: "#FFFFFF", "stroke-width": 13, "stroke-linecap": "round", "stroke-linejoin": "round" }, layerMain);
      el("polyline", { points: ptsAttr(pts), fill: "none", stroke: "#0F766E", "stroke-width": 8.2, "stroke-linecap": "round", "stroke-linejoin": "round" }, layerMain);
    });

    // Keep main landmark labels clear of sector badges in overview mode
    const landmarkOverrides = {
      "شارع الجمعية الزراعية": [-440, -90],
      "شارع مهندس جوهر إبراهيم": [180, 128],
      "شارع أرض اللواء / محور كمال عامر": [490, -340],
      "طريق أوسيم - البراجيل": [-2180, -380],
    };
    DATA.labels.forEach((lb) => {
      const xy = landmarkOverrides[lb.text] || lb.xy;
      const g = el("g", {
        "data-fixed-scale": "1",
        "data-cx": xy[0],
        "data-cy": xy[1],
        "data-rot": "0",
        "pointer-events": "none",
      }, layerLabels);
      const w = Math.max(145, lb.text.length * 7.2 + 24);
      el("rect", {
        x: -w / 2, y: -13, width: w, height: 26, rx: 13,
        fill: lb.bg, stroke: "#FFFFFF", "stroke-width": 2, filter: "url(#pillShadow)",
      }, g);
      const t = el("text", {
        x: 0, y: 4.2, "text-anchor": "middle",
        "font-family": "Segoe UI, Tahoma, Arial", "font-size": 12, "font-weight": 800, fill: "#FFFFFF",
      }, g);
      t.textContent = lb.text;
    });
  }

  // ---------- Dynamic Sector & Street Map Layers ----------
  function renderInteractiveMapLayers() {
    const layerHulls = $("layerSectorHulls");
    const layerStreets = $("layerSectorStreets");
    const layerPills = $("layerStreetPills");
    layerHulls.innerHTML = "";
    layerStreets.innerHTML = "";
    layerPills.innerHTML = "";

    const selSec = DATA.sectors.find((s) => s.id === state.selectedSectorId);

    // 1. Sector Hulls
    DATA.sectors.forEach((sec) => {
      const isSelected = selSec && selSec.id === sec.id;
      const dimmed = selSec && !isSelected;
      const poly = el("polygon", {
        points: ptsAttr(sec.hull),
        fill: sec.accent,
        "fill-opacity": isSelected ? 0.12 : (dimmed ? 0.03 : 0.16),
        stroke: sec.accent,
        "stroke-width": isSelected ? 4 : (dimmed ? 1.5 : 3),
        "stroke-dasharray": "10 6",
        "stroke-linejoin": "round",
        class: "sector-hull",
      }, layerHulls);

      poly.addEventListener("click", (e) => {
        e.stopPropagation();
        selectSector(sec.id);
      });
      poly.addEventListener("mousemove", (e) => {
        if (!isSelected) {
          const adm = getSectorAdmin(sec.id);
          const supLine = adm.supervisor ? `<br/>👤 المسؤول: ${escapeHtml(adm.supervisor)}` : `<br/>⚠️ لم يتم تعيين مسؤول بعد`;
          showTooltip(e, `<strong>${sec.title}</strong> — ${sec.subtitle}<br/>🛣️ ${sec.streets.length} شوارع (${(sec.total_length_m / 1000).toFixed(2)} كم)${supLine}`);
        }
      });
      poly.addEventListener("mouseleave", hideTooltip);
    });

    // 2. Streets
    DATA.sectors.forEach((sec) => {
      const isSelected = selSec && selSec.id === sec.id;
      const dimmed = selSec && !isSelected;

      sec.streets.forEach((st) => {
        const isStSelected = state.selectedStreetId === st.id;
        const col = isSelected ? st.color : sec.accent;
        const strokeW = isSelected ? (isStSelected ? 9.5 : 5.8) : (dimmed ? 2 : 3.8);
        const opacity = dimmed ? 0.25 : 1;

        st.lines.forEach((line) => {
          if (isSelected) {
            el("polyline", {
              points: ptsAttr(line), fill: "none", stroke: "#FFFFFF",
              "stroke-width": isStSelected ? 14 : 9.5, "stroke-linecap": "round", "stroke-linejoin": "round",
            }, layerStreets);
          }
          const pl = el("polyline", {
            points: ptsAttr(line), fill: "none", stroke: col,
            "stroke-width": strokeW, "stroke-linecap": "round", "stroke-linejoin": "round",
            opacity, class: isStSelected ? "street-hit street-pulse" : "street-hit",
          }, layerStreets);

          pl.addEventListener("click", (e) => {
            e.stopPropagation();
            if (!isSelected) {
              selectSector(sec.id, st.id);
            } else {
              selectStreet(st.id);
            }
          });
          pl.addEventListener("mousemove", (e) => {
            const note = state.adminData.streets[st.id];
            const noteHtml = note ? `<br/>📝 ${escapeHtml(note)}` : "";
            showTooltip(e, `<strong>${st.idx}. ${escapeHtml(st.name)}</strong><br/>${escapeHtml(sec.title)} • ${st.length_m} م<br/>${escapeHtml(st.conn)}${noteHtml}`);
          });
          pl.addEventListener("mouseleave", hideTooltip);
        });

        if (isSelected) {
          st.junctions.forEach((jp) => {
            el("circle", {
              cx: jp[0], cy: jp[1], r: 5.5, fill: col, stroke: "#FFFFFF", "stroke-width": 2,
              "pointer-events": "none",
            }, layerStreets);
          });
        }
      });
    });

    // 3. Sector Labels (in Overview mode) OR Street Number+Name Pills (in Sector Detail mode)
    // Clean non-overlapping label positions for combined overview
    const OVERVIEW_POS = {
      sector_1: [-255, -340],
      sector_2: [-40, -340],
      sector_3: [195, -210],
      sector_4: [-225, 250],
      sector_5: [-20, 250],
      sector_6: [205, 340],
      sector_7: [42, -32],
      sector_8: [248, -18],
      sector_9: [-1450, -90],
    };

    if (!selSec) {
      DATA.sectors.forEach((sec) => {
        const adm = getSectorAdmin(sec.id);
        const pos = OVERVIEW_POS[sec.id] || sec.center;
        const g = el("g", {
          "data-fixed-scale": "1",
          "data-cx": pos[0],
          "data-cy": pos[1],
          "data-rot": "0",
          class: "sector-badge-g",
        }, layerPills);

        const hasSup = Boolean(adm.supervisor);
        const h = hasSup ? 40 : 28;
        const w = hasSup ? 108 : 76;
        el("rect", {
          x: -w / 2, y: -h / 2, width: w, height: h, rx: 13,
          fill: sec.accent, stroke: "#FFFFFF", "stroke-width": 2.4, filter: "url(#pillShadow)",
        }, g);

        const t1 = el("text", {
          x: 0, y: hasSup ? -3 : 4.8, "text-anchor": "middle",
          "font-family": "Segoe UI, Tahoma, Arial", "font-size": 13.5, "font-weight": 900, fill: "#FFFFFF",
        }, g);
        t1.textContent = sec.title;

        if (hasSup) {
          const t2 = el("text", {
            x: 0, y: 12, "text-anchor": "middle",
            "font-family": "Segoe UI, Tahoma, Arial", "font-size": 10, "font-weight": 700, fill: "#F8FAFC",
          }, g);
          t2.textContent = adm.supervisor.length > 15 ? adm.supervisor.slice(0, 14) + "…" : adm.supervisor;
        }

        g.addEventListener("click", (e) => {
          e.stopPropagation();
          selectSector(sec.id);
        });
      });
    } else {
      const stagger = [0.34, 0.62, 0.46, 0.72, 0.30, 0.56, 0.40, 0.68, 0.36, 0.60, 0.50];
      const placed = [];

      selSec.streets.forEach((st, i) => {
        const mainLine = st.lines.reduce((a, b) => (b.length > a.length ? b : a), st.lines[0]);
        const fracs = [stagger[i % stagger.length], 0.50, 0.35, 0.65, 0.28, 0.74, 0.42, 0.58];
        let best = pointAndAngle(mainLine, fracs[0]);
        let bestMinD = -1;
        for (const f of fracs) {
          const cand = pointAndAngle(mainLine, f);
          if (placed.length === 0) { best = cand; break; }
          const md = Math.min(...placed.map((p) => Math.hypot(cand.x - p.x, cand.y - p.y)));
          if (md > bestMinD) { bestMinD = md; best = cand; }
          if (md > 62) { best = cand; break; }
        }
        placed.push(best);

        const isStSelected = state.selectedStreetId === st.id;
        const rot = best.pxLen < 55 ? 0 : best.ang;
        const g = el("g", {
          "data-fixed-scale": "1",
          "data-cx": best.x.toFixed(1),
          "data-cy": best.y.toFixed(1),
          "data-rot": state.showStreetNames ? rot.toFixed(1) : "0",
          class: "sector-badge-g",
        }, layerPills);

        if (state.showStreetNames) {
          const lbl = shortLabel(st.name);
          const pw = Math.max(90, Math.min(196, Math.round(lbl.length * 7.2 + 42)));
          const ph = 24;
          const hw = pw / 2;
          const hh = ph / 2;
          const ncx = hw - 12.5;
          const txtCx = (-hw + 6 + (ncx - 11.5)) / 2;
          el("rect", {
            x: -hw, y: -hh, width: pw, height: ph, rx: 12,
            fill: isStSelected ? st.color : "#FFFFFF",
            "fill-opacity": 0.96,
            stroke: isStSelected ? "#0F172A" : st.color,
            "stroke-width": isStSelected ? 2.6 : 2,
            filter: "url(#pillShadow)",
          }, g);
          el("circle", {
            cx: ncx, cy: 0, r: 9.8,
            fill: isStSelected ? "#FFFFFF" : st.color,
          }, g);
          const tn = el("text", {
            x: ncx, y: 3.8, "text-anchor": "middle",
            "font-family": "Segoe UI, Tahoma, Arial", "font-size": 11.2, "font-weight": 900,
            fill: isStSelected ? st.color : "#FFFFFF",
          }, g);
          tn.textContent = st.idx;

          const ts = el("text", {
            x: txtCx.toFixed(1), y: 3.8, "text-anchor": "middle",
            "font-family": "Segoe UI, Tahoma, Arial", "font-size": 10.8, "font-weight": 800,
            fill: isStSelected ? "#FFFFFF" : "#0F172A",
          }, g);
          ts.textContent = lbl;
        } else {
          el("circle", {
            cx: 0, cy: 0, r: isStSelected ? 17 : 14,
            fill: st.color, stroke: "#FFFFFF", "stroke-width": 2.5, filter: "url(#pillShadow)",
          }, g);
          const tn = el("text", {
            x: 0, y: 4.5, "text-anchor": "middle",
            "font-family": "Segoe UI, Tahoma, Arial", "font-size": 13, "font-weight": 900, fill: "#FFFFFF",
          }, g);
          tn.textContent = st.idx;
        }

        g.addEventListener("click", (e) => {
          e.stopPropagation();
          selectStreet(st.id);
        });
      });
    }

    updateDynamicLabelScale();
  }

  // ---------- Sidebar Rendering ----------
  function renderOverviewSidebar() {
    const list = $("sectorCardsList");
    list.innerHTML = "";

    let assignedCount = 0;
    DATA.sectors.forEach((sec) => {
      const adm = getSectorAdmin(sec.id);
      if (adm.supervisor && adm.supervisor.trim()) assignedCount++;
    });
    $("kpiAssignedText").textContent = `${assignedCount} / ${DATA.sectors.length} معيّن`;

    const filtered = DATA.sectors.filter((sec) => {
      if (state.filter === "all") return true;
      const adm = getSectorAdmin(sec.id);
      return (adm.status || "unassigned") === state.filter;
    });

    if (filtered.length === 0) {
      list.innerHTML = `<div class="empty-admin-box">لا توجد قطاعات مطابقة لهذا التصنيف حالياً.</div>`;
      return;
    }

    filtered.forEach((sec) => {
      const adm = getSectorAdmin(sec.id);
      const stMeta = STATUS_META[adm.status || "unassigned"] || STATUS_META.unassigned;
      const card = document.createElement("div");
      card.className = "sector-card";
      card.innerHTML = `
        <div class="sc-num" style="background:${sec.accent}">${sec.num}</div>
        <div class="sc-body">
          <div class="sc-top">
            <span class="sc-title">${sec.title}</span>
            <span class="status-pill ${stMeta.cls}">${stMeta.label}</span>
          </div>
          <div class="sc-sub">${sec.subtitle}</div>
          <div class="sc-meta">🛣️ ${sec.streets.length} شوارع كاملة • ${(sec.total_length_m / 1000).toFixed(2)} كم</div>
          <div class="sc-sup">
            <span>${adm.supervisor ? `👤 ${escapeHtml(adm.supervisor)}` : "👤 لم يُعيّن مسؤول بعد"}</span>
            <span>${adm.phone ? `📞 ${escapeHtml(adm.phone)}` : ""}</span>
          </div>
        </div>
      `;
      card.addEventListener("click", () => selectSector(sec.id));
      list.appendChild(card);
    });
  }

  function renderSectorDetail() {
    const sec = DATA.sectors.find((s) => s.id === state.selectedSectorId);
    if (!sec) return;

    const adm = getSectorAdmin(sec.id);
    const stMeta = STATUS_META[adm.status || "unassigned"] || STATUS_META.unassigned;

    $("detailHeader").style.background = `linear-gradient(135deg, ${sec.accent}, #0F172A)`;
    $("detailBadge").textContent = sec.title;
    $("detailStatusPill").textContent = stMeta.label;
    $("detailStatusPill").className = `status-pill ${stMeta.cls}`;
    $("detailSubtitle").textContent = sec.subtitle;
    $("detailBounds").textContent = sec.bounds_desc;
    $("detailStreetCount").textContent = sec.streets.length;
    $("detailLength").textContent = `${(sec.total_length_m / 1000).toFixed(2)} كم`;

    $("btnEditSectorAdmin").classList.toggle("hidden", !state.isAdmin);
    $("adminEditForm").classList.add("hidden");
    $("adminReadView").classList.remove("hidden");

    const readView = $("adminReadView");
    const hasAny = adm.supervisor || adm.phone || adm.company || adm.schedule || adm.crew || adm.notes;
    if (!hasAny) {
      readView.innerHTML = `
        <div class="empty-admin-box">
          لم يتم إدخال بيانات المسؤول عن القمامة لهذا القطاع بعد.
          ${state.isAdmin ? "<br/>اضغط <strong>تعديل البيانات</strong> بالأعلى للإضافة." : "<br/>سجّل دخولك كـ <strong>أدمن</strong> لإضافة المسؤول والجدول."}
        </div>`;
    } else {
      const cleanPhone = (adm.phone || "").replace(/[^\d+]/g, "");
      const waLink = cleanPhone ? `https://wa.me/${cleanPhone.startsWith("0") ? "2" + cleanPhone : cleanPhone}` : "";
      readView.innerHTML = `
        <div class="info-cell">
          <div class="info-lbl">المسؤول عن ملف القمامة</div>
          <div class="info-val">${escapeHtml(adm.supervisor || "—")}</div>
        </div>
        <div class="info-cell">
          <div class="info-lbl">الهاتف / الواتساب</div>
          <div class="info-val" dir="ltr" style="text-align:right">
            ${cleanPhone ? `<a href="${waLink}" target="_blank" rel="noopener">📱 ${escapeHtml(adm.phone)}</a>` : "—"}
          </div>
        </div>
        <div class="info-cell">
          <div class="info-lbl">الشركة / السيارة</div>
          <div class="info-val">${escapeHtml(adm.company || "—")}</div>
        </div>
        <div class="info-cell">
          <div class="info-lbl">مواعيد الجمع</div>
          <div class="info-val">${escapeHtml(adm.schedule || "—")}</div>
        </div>
        ${adm.crew ? `<div class="info-cell full"><div class="info-lbl">العمالة / المعدات</div><div class="info-val">${escapeHtml(adm.crew)}</div></div>` : ""}
        ${adm.notes ? `<div class="info-cell full"><div class="info-lbl">ملاحظات تشغيلية</div><div class="info-val">${escapeHtml(adm.notes)}</div></div>` : ""}
      `;
    }

    // Streets list
    const stList = $("detailStreetsList");
    stList.innerHTML = "";
    sec.streets.forEach((st) => {
      const note = state.adminData.streets[st.id] || "";
      const item = document.createElement("div");
      item.className = `street-item ${state.selectedStreetId === st.id ? "active" : ""}`;
      item.dataset.streetId = st.id;
      item.innerHTML = `
        <div class="st-badge" style="background:${st.color}">${st.idx}</div>
        <div class="st-content">
          <div class="st-name">${escapeHtml(st.name)}</div>
          <div class="st-sub">${escapeHtml(st.conn)} • الطول: ${st.length_m} م</div>
          <div class="st-note-row">
            ${note ? `<span class="st-note-pill">📝 ${escapeHtml(note)}</span>` : ""}
            ${state.isAdmin ? `<button class="st-note-btn" data-edit-st="${st.id}">${note ? "تعديل الملاحظة" : "+ إضافة ملاحظة للشارع"}</button>` : ""}
          </div>
        </div>
      `;
      item.addEventListener("click", (e) => {
        if (e.target.dataset.editSt) {
          e.stopPropagation();
          editStreetNote(st);
          return;
        }
        selectStreet(st.id);
      });
      stList.appendChild(item);
    });
  }

  function editStreetNote(st) {
    const cur = state.adminData.streets[st.id] || "";
    const val = prompt(`ملاحظة تشغيلية لـ «${st.name}» (اتركه فارغاً للحذف):`, cur);
    if (val === null) return;
    if (val.trim()) state.adminData.streets[st.id] = val.trim();
    else delete state.adminData.streets[st.id];
    saveAdminData();
    renderSectorDetail();
    showToast("تم حفظ ملاحظة الشارع");
  }

  // ---------- Navigation Actions ----------
  function selectSector(sectorId, focusStreetId = null) {
    state.selectedSectorId = sectorId;
    state.selectedStreetId = focusStreetId;
    const sec = DATA.sectors.find((s) => s.id === sectorId);
    if (!sec) return;

    $("overviewPanel").classList.add("hidden");
    $("detailPanel").classList.remove("hidden");
    $("mapBanner").textContent = `${sec.title}: ${sec.subtitle} (${sec.streets.length} شوارع كاملة)`;

    renderSectorDetail();
    renderInteractiveMapLayers();
    fitBBox(sec.bbox, 0.16, true);
    hideTooltip();

    if (focusStreetId) {
      const row = document.querySelector(`.street-item[data-street-id="${focusStreetId}"]`);
      if (row) row.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }

  function selectStreet(streetId) {
    state.selectedStreetId = state.selectedStreetId === streetId ? null : streetId;
    renderSectorDetail();
    renderInteractiveMapLayers();
    if (state.selectedStreetId) {
      const row = document.querySelector(`.street-item[data-street-id="${streetId}"]`);
      if (row) row.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }

  function showOverview() {
    state.selectedSectorId = null;
    state.selectedStreetId = null;
    $("detailPanel").classList.add("hidden");
    $("overviewPanel").classList.remove("hidden");
    $("mapBanner").textContent = "الخريطة المجمعة — اضغط على أي قطاع للتكبير وعرض أسماء الشوارع بالكامل";
    renderOverviewSidebar();
    renderInteractiveMapLayers();
    fitBBox(DATA.urban_bbox, 0.08, true);
  }

  // ---------- Tooltip ----------
  function showTooltip(e, htmlStr) {
    const stageRect = svg.getBoundingClientRect();
    tooltip.innerHTML = htmlStr;
    tooltip.classList.remove("hidden");
    const x = e.clientX - stageRect.left + 14;
    const y = e.clientY - stageRect.top + 14;
    tooltip.style.left = Math.min(x, stageRect.width - 270) + "px";
    tooltip.style.top = Math.min(y, stageRect.height - 90) + "px";
  }

  function hideTooltip() {
    tooltip.classList.add("hidden");
  }

  function escapeHtml(str) {
    return String(str).replace(/[&<>"']/g, (m) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m]));
  }

  // ---------- Pan & Zoom ----------
  svg.addEventListener("wheel", (e) => {
    e.preventDefault();
    const rect = svg.getBoundingClientRect();
    const mx = (e.clientX - rect.left) / rect.width;
    const my = (e.clientY - rect.top) / rect.height;
    const factor = e.deltaY > 0 ? 1.18 : 1 / 1.18;
    const nw = Math.max(120, Math.min(6000, state.viewBox.w * factor));
    const nh = (nw / state.viewBox.w) * state.viewBox.h;
    state.viewBox.x += (state.viewBox.w - nw) * mx;
    state.viewBox.y += (state.viewBox.h - nh) * my;
    state.viewBox.w = nw;
    state.viewBox.h = nh;
    applyViewBox();
  }, { passive: false });

  svg.addEventListener("mousedown", (e) => {
    if (e.button !== 0) return;
    state.isPanning = true;
    state.panStart = { cx: e.clientX, cy: e.clientY, vx: state.viewBox.x, vy: state.viewBox.y };
  });

  window.addEventListener("mousemove", (e) => {
    if (!state.isPanning || !state.panStart) return;
    const rect = svg.getBoundingClientRect();
    const dx = (e.clientX - state.panStart.cx) * (state.viewBox.w / rect.width);
    const dy = (e.clientY - state.panStart.cy) * (state.viewBox.h / rect.height);
    state.viewBox.x = state.panStart.vx - dx;
    state.viewBox.y = state.panStart.vy - dy;
    applyViewBox();
  });

  window.addEventListener("mouseup", () => {
    state.isPanning = false;
  });

  function zoomBy(factor) {
    const cx = state.viewBox.x + state.viewBox.w / 2;
    const cy = state.viewBox.y + state.viewBox.h / 2;
    state.viewBox.w = Math.max(120, Math.min(6000, state.viewBox.w * factor));
    state.viewBox.h = Math.max(120, Math.min(6000, state.viewBox.h * factor));
    state.viewBox.x = cx - state.viewBox.w / 2;
    state.viewBox.y = cy - state.viewBox.h / 2;
    applyViewBox();
  }

  // ---------- Search ----------
  function setupSearch() {
    const input = $("globalSearch");
    const drop = $("searchResults");

    input.addEventListener("input", () => {
      const q = input.value.trim().toLowerCase();
      if (!q) {
        drop.classList.add("hidden");
        return;
      }
      const matches = [];
      DATA.sectors.forEach((sec) => {
        const adm = getSectorAdmin(sec.id);
        if (
          sec.title.toLowerCase().includes(q) ||
          sec.subtitle.toLowerCase().includes(q) ||
          (adm.supervisor && adm.supervisor.toLowerCase().includes(q)) ||
          (adm.company && adm.company.toLowerCase().includes(q))
        ) {
          matches.push({ type: "sector", sec, label: `${sec.title} — ${sec.subtitle}`, sub: adm.supervisor ? `المسؤول: ${adm.supervisor}` : sec.bounds_desc });
        }
        sec.streets.forEach((st) => {
          if (st.name.toLowerCase().includes(q)) {
            matches.push({ type: "street", sec, st, label: st.name, sub: `${sec.title} (شارع رقم ${st.idx} • ${st.length_m} م)` });
          }
        });
      });

      if (matches.length === 0) {
        drop.innerHTML = `<div class="search-item"><span class="search-item-sub">لا توجد نتائج مطابقة لـ «${escapeHtml(q)}»</span></div>`;
      } else {
        drop.innerHTML = "";
        matches.slice(0, 14).forEach((m) => {
          const div = document.createElement("div");
          div.className = "search-item";
          div.innerHTML = `
            <div>
              <div class="search-item-main">${escapeHtml(m.label)}</div>
              <div class="search-item-sub">${escapeHtml(m.sub)}</div>
            </div>
            <span class="search-pill" style="background:${m.sec.accent}">${m.sec.title}</span>
          `;
          div.addEventListener("click", () => {
            drop.classList.add("hidden");
            input.value = "";
            selectSector(m.sec.id, m.st ? m.st.id : null);
          });
          drop.appendChild(div);
        });
      }
      drop.classList.remove("hidden");
    });

    document.addEventListener("click", (e) => {
      if (!e.target.closest(".search-wrap")) drop.classList.add("hidden");
    });
  }

  // ---------- Admin Auth & Form ----------
  function setAdminMode(active) {
    state.isAdmin = active;
    $("adminBar").classList.toggle("hidden", !active);
    $("btnAdminToggle").textContent = active ? "✅ وضع الأدمن" : "🔐 دخول الأدمن";
    if (state.selectedSectorId) renderSectorDetail();
    else renderOverviewSidebar();
  }

  function setupAdmin() {
    $("btnAdminToggle").addEventListener("click", () => {
      if (state.isAdmin) {
        showToast("أنت بالفعل داخل وضع الأدمن");
        return;
      }
      $("loginError").classList.add("hidden");
      $("pinInput").value = "";
      $("loginModal").classList.remove("hidden");
      setTimeout(() => $("pinInput").focus(), 40);
    });

    $("btnCloseLogin").addEventListener("click", () => $("loginModal").classList.add("hidden"));
    $("loginModal").querySelector(".modal-backdrop").addEventListener("click", () => $("loginModal").classList.add("hidden"));

    $("loginForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const savedPin = localStorage.getItem(PIN_KEY) || "1234";
      if ($("pinInput").value.trim() === savedPin) {
        $("loginModal").classList.add("hidden");
        setAdminMode(true);
        showToast("تم تسجيل دخول الأدمن بنجاح");
      } else {
        $("loginError").classList.remove("hidden");
      }
    });

    $("btnAdminLogout").addEventListener("click", () => {
      setAdminMode(false);
      showToast("تم الخروج من وضع الأدمن");
    });

    $("btnChangePin").addEventListener("click", () => {
      const np = prompt("أدخل رمز الأدمن الجديد:");
      if (np && np.trim().length >= 3) {
        localStorage.setItem(PIN_KEY, np.trim());
        showToast("تم تغيير رمز الأدمن بنجاح");
      }
    });

    $("btnEditSectorAdmin").addEventListener("click", () => {
      const adm = getSectorAdmin(state.selectedSectorId);
      $("fSupervisor").value = adm.supervisor || "";
      $("fPhone").value = adm.phone || "";
      $("fCompany").value = adm.company || "";
      $("fSchedule").value = adm.schedule || "";
      $("fStatus").value = adm.status || "unassigned";
      $("fCrew").value = adm.crew || "";
      $("fNotes").value = adm.notes || "";
      $("adminReadView").classList.add("hidden");
      $("adminEditForm").classList.remove("hidden");
    });

    $("btnCancelAdminEdit").addEventListener("click", () => {
      $("adminEditForm").classList.add("hidden");
      $("adminReadView").classList.remove("hidden");
    });

    $("adminEditForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const sid = state.selectedSectorId;
      if (!sid) return;
      state.adminData.sectors[sid] = {
        supervisor: $("fSupervisor").value.trim(),
        phone: $("fPhone").value.trim(),
        company: $("fCompany").value.trim(),
        schedule: $("fSchedule").value.trim(),
        status: $("fStatus").value,
        crew: $("fCrew").value.trim(),
        notes: $("fNotes").value.trim(),
        updatedAt: new Date().toISOString(),
      };
      await saveAdminData();
      renderSectorDetail();
      renderOverviewSidebar();
      renderInteractiveMapLayers();
      showToast("تم حفظ بيانات القطاع بنجاح ✅");
    });

    // Publish directly to GitHub Pages
    $("btnGithubPublish").addEventListener("click", publishToGitHub);

    // Export JSON (admin_data.json)
    $("btnExportJson").addEventListener("click", () => {
      const blob = new Blob([JSON.stringify(state.adminData, null, 2)], { type: "application/json" });
      downloadBlob(blob, "admin_data.json");
      showToast("تم تنزيل admin_data.json — يمكنك رفعه لمستودع GitHub لتحديث الموقع للجميع");
    });

    // Export Excel-ready UTF-8 CSV
    $("btnExportCsv").addEventListener("click", () => {
      const rows = [["القطاع", "النطاق", "عدد الشوارع", "إجمالي الطول (كم)", "المسؤول عن القمامة", "الهاتف", "الشركة/السيارة", "مواعيد الجمع", "الحالة", "العمالة", "ملاحظات", "أسماء الشوارع"]];
      DATA.sectors.forEach((sec) => {
        const a = getSectorAdmin(sec.id);
        rows.push([
          sec.title,
          sec.subtitle,
          sec.streets.length,
          (sec.total_length_m / 1000).toFixed(2),
          a.supervisor || "",
          a.phone || "",
          a.company || "",
          a.schedule || "",
          (STATUS_META[a.status || "unassigned"] || STATUS_META.unassigned).label,
          a.crew || "",
          a.notes || "",
          sec.streets.map((s) => `${s.idx}. ${s.name}`).join(" | "),
        ]);
      });
      const csv = "\uFEFF" + rows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(",")).join("\r\n");
      downloadBlob(new Blob([csv], { type: "text/csv;charset=utf-8" }), "تقرير_قطاعات_النظافة_بشتيل.csv");
      showToast("تم تصدير التقرير لملف Excel CSV");
    });

    // Import JSON
    $("importJsonInput").addEventListener("change", (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = async () => {
        try {
          const parsed = JSON.parse(reader.result);
          state.adminData = {
            sectors: parsed.sectors || {},
            streets: parsed.streets || {},
          };
          await saveAdminData();
          if (state.selectedSectorId) renderSectorDetail();
          renderOverviewSidebar();
          renderInteractiveMapLayers();
          showToast("تم استيراد البيانات بنجاح ✅");
        } catch {
          showToast("ملف JSON غير صالح");
        }
      };
      reader.readAsText(file, "utf-8");
      e.target.value = "";
    });
  }

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // ---------- PNG Modal ----------
  function openPngModal(title, src) {
    $("pngModalTitle").textContent = title;
    $("pngPreviewImg").src = src + "?t=" + Date.now();
    $("pngDownloadLink").href = src;
    $("pngDownloadLink").download = src.split("/").pop();
    $("pngModal").classList.remove("hidden");
  }

  // ---------- Wire Controls & Init ----------
  async function init() {
    await loadAdminData();
    renderBaseLayers();
    renderOverviewSidebar();
    renderInteractiveMapLayers();
    fitBBox(DATA.urban_bbox, 0.08, false);

    setupSearch();
    setupAdmin();

    $("btnBackOverview").addEventListener("click", showOverview);
    $("btnZoomIn").addEventListener("click", () => zoomBy(1 / 1.35));
    $("btnZoomOut").addEventListener("click", () => zoomBy(1.35));
    $("btnResetUrban").addEventListener("click", () => {
      if (state.selectedSectorId) {
        const sec = DATA.sectors.find((s) => s.id === state.selectedSectorId);
        if (sec) fitBBox(sec.bbox, 0.16, true);
      } else {
        fitBBox(DATA.urban_bbox, 0.08, true);
      }
    });
    $("btnViewFull").addEventListener("click", () => fitBBox(DATA.full_bbox, 0.06, true));
    $("btnToggleNames").addEventListener("click", (e) => {
      state.showStreetNames = !state.showStreetNames;
      e.currentTarget.classList.toggle("active", state.showStreetNames);
      renderInteractiveMapLayers();
    });

    $("btnMasterPng").addEventListener("click", () => openPngModal("الخريطة المجمعة للقطاعات (1 – 9)", DATA.master_png));
    $("btnDownloadSectorPng").addEventListener("click", () => {
      const sec = DATA.sectors.find((s) => s.id === state.selectedSectorId);
      if (sec) openPngModal(`صورة ${sec.title} — ${sec.subtitle}`, sec.png);
    });
    $("btnPrintSector").addEventListener("click", () => window.print());
    $("btnClosePng").addEventListener("click", () => $("pngModal").classList.add("hidden"));
    $("pngModal").querySelector(".modal-backdrop").addEventListener("click", () => $("pngModal").classList.add("hidden"));

    document.querySelectorAll(".chip").forEach((ch) => {
      ch.addEventListener("click", () => {
        document.querySelectorAll(".chip").forEach((x) => x.classList.remove("active"));
        ch.classList.add("active");
        state.filter = ch.dataset.filter;
        renderOverviewSidebar();
      });
    });

    window.addEventListener("resize", updateDynamicLabelScale);
  }

  init();
})();
