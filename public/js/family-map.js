/* Bản đồ ba lớp — Leaflet / OpenStreetMap */
(function () {
    'use strict';
    const API = '/api/map';
    const layerNames = { people: 'Thành viên', grave: 'Mộ phần', heritage: 'Di sản' };
    const layerColors = { people: '#2563eb', grave: '#16a34a', heritage: '#d97706' };
    let map = null;
    let markerLayer = null;
    let baseTileLayer = null;
    let baseTileFallbackActive = false;
    let baseTileErrorCount = 0;
    let baseTileLoadCount = 0;
    let baseTileFallbackTimer = null;

    function installBaseMapLayer() {
        const osm = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
            subdomains: ['a', 'b', 'c'],
            maxZoom: 19,
            crossOrigin: true,
            attribution: '&copy; OpenStreetMap contributors'
        });
        baseTileLayer = osm;
        baseTileFallbackActive = false;
        baseTileErrorCount = 0;
        baseTileLoadCount = 0;

        const useFallback = reason => {
            if (baseTileFallbackActive || !map) return;
            baseTileFallbackActive = true;
            if (baseTileFallbackTimer) clearTimeout(baseTileFallbackTimer);
            map.removeLayer(osm);
            // Esri World Street Map is a public, keyless fallback. Its URL order is z/y/x.
            const esri = L.tileLayer(
                'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}',
                {
                    maxZoom: 19,
                    crossOrigin: true,
                    attribution: 'Tiles &copy; Esri — Sources: Esri, HERE, Garmin, OpenStreetMap contributors'
                }
            );
            baseTileLayer = esri;
            let fallbackErrors = 0;
            esri.on('tileerror', () => {
                fallbackErrors += 1;
                if (fallbackErrors >= 3) {
                    const summary = $('map-summary');
                    if (summary) summary.textContent = 'Không tải được bản đồ nền. Vui lòng kiểm tra kết nối mạng.';
                }
            });
            esri.addTo(map);
            const summary = $('map-summary');
            if (summary && reason) summary.dataset.basemap = 'fallback';
        };

        osm.on('tileload', () => { baseTileLoadCount += 1; });
        osm.on('tileerror', () => {
            baseTileErrorCount += 1;
            if (baseTileErrorCount >= 3 && baseTileLoadCount === 0) {
                useFallback('osm-tile-error');
            }
        });
        osm.addTo(map);
        // Catch cases where the tile server silently stalls instead of returning an error.
        baseTileFallbackTimer = setTimeout(() => {
            if (baseTileLoadCount === 0) useFallback('osm-tile-timeout');
        }, 9000);
        osm.once('load', () => {
            if (baseTileFallbackTimer) clearTimeout(baseTileFallbackTimer);
        });
    }
    let active = { people: true, grave: true, heritage: true };
    let data = { people: [], grave: [], heritage: [] };
    let editing = null;
    let selectedMember = null;
    let adminDivisions = { provinces: [], wards: [] };
    let adminDivisionsPromise = null;

    const $ = id => document.getElementById(id);
    const token = () => localStorage.getItem('token') || '';
    const escapeHtml = value => String(value == null ? '' : value).replace(/[&<>"']/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;', "'":'&#39;' }[c]));
    const hasPoint = item => Number.isFinite(Number(item.latitude)) && Number.isFinite(Number(item.longitude)) && item.latitude !== null && item.longitude !== null;
    const fmt = item => [item.address, item.hamlet || item.gps_hamlet, item.ward || item.gps_ward, item.province || item.gps_province].filter(Boolean).join(' · ');
    async function request(path, options = {}) {
        const response = await fetch(API + path, {
            ...options,
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token(), ...(options.headers || {}) }
        });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(payload.message || 'Không thể thực hiện yêu cầu.');
        return payload;
    }
    function ensureMap() {
        if (map) { map.invalidateSize(); return; }
        map = L.map('family-map-canvas', { scrollWheelZoom: true }).setView([16.2, 106.2], 5);
        installBaseMapLayer();
        markerLayer = L.layerGroup().addTo(map);
        map.on('click', event => {
            const lat = event.latlng.lat.toFixed(6);
            const lng = event.latlng.lng.toFixed(6);
            if (selectedMember) {
                $('map-latitude').value = lat;
                $('map-longitude').value = lng;
                $('map-coordinate-hint').dataset.precision='exact';
                $('map-coordinate-hint').textContent = 'Đã chọn tọa độ cho ' + selectedMember.full_name + ': ' + lat + ', ' + lng;
            } else if (!$('map-editor').hidden) {
                $('map-latitude').value = lat;
                $('map-longitude').value = lng;
                $('map-coordinate-hint').dataset.precision='exact'; $('map-coordinate-hint').textContent = 'Đã chọn vị trí trên bản đồ: ' + lat + ', ' + lng;
            }
        });
    }
    function setTabVisible() {
        const tab = $('family-map-tab');
        if (tab && tab.classList.contains('active')) {
            ensureMap();
            setTimeout(() => map.invalidateSize(), 80);
        }
    }
    function renderMarkers() {
        if (!map) return;
        markerLayer.clearLayers();
        const all = [
            ...(active.people ? data.people : []).map(x => ({ ...x, layer: 'people', label: x.full_name, subtitle: x.address || 'Vị trí thành viên' })),
            ...(active.grave ? data.grave : []).map(x => ({ ...x, layer: 'grave', label: x.title, subtitle: x.category || 'Mộ phần' })),
            ...(active.heritage ? data.heritage : []).map(x => ({ ...x, layer: 'heritage', label: x.title, subtitle: x.category || 'Di sản' }))
        ];
        all.filter(hasPoint).forEach(item => {
            const color = layerColors[item.layer];
            const icon = L.divIcon({
                className: 'family-map-pin-wrap',
                html: '<span class="family-map-pin family-map-pin-' + item.layer + '" style="--pin-color:' + color + '" aria-label="' + escapeHtml(layerNames[item.layer]) + '"></span>',
                iconSize: [12, 12], iconAnchor: [6, 6]
            });
            const marker = L.marker([Number(item.latitude), Number(item.longitude)], { icon }).addTo(markerLayer);
            marker.bindPopup('<div class="family-map-popup"><strong>' + escapeHtml(item.label) + '</strong><span>' +
                escapeHtml(layerNames[item.layer]) + ' · ' + escapeHtml(item.subtitle) + '</span>' +
                '<small>' + escapeHtml(fmt(item)) + '</small>' +
                (item.description ? '<p>' + escapeHtml(item.description) + '</p>' : '') +
                (item.layer === 'people' ? '<button type="button" class="map-edit-location" data-member-id="' + escapeHtml(item.id) + '">Sửa tọa độ thành viên</button>' : '<button type="button" class="map-edit-feature" data-feature-id="' + escapeHtml(item._id) + '">Sửa địa điểm</button>') +
                '</div>');
            marker.on('popupopen', event => {
                const root = event.popup.getElement();
                const btn = root?.querySelector('.map-edit-location, .map-edit-feature');
                if (btn) btn.addEventListener('click', () => {
                    if (item.layer === 'people') selectMemberForGps(item);
                    else openEditor(item);
                });
            });
        });
        const count = all.length;
        const located = all.filter(hasPoint).length;
        $('map-summary').textContent = located + '/' + count + ' mục đã có tọa độ chính xác';
        $('map-missing-summary').textContent = (count - located) + ' mục chưa có tọa độ';
        const pins = markerLayer.getLayers();
        if (pins.length && !window.__familyMapFirstFit) {
            map.fitBounds(L.featureGroup(pins).getBounds().pad(0.12), { maxZoom: 13 });
            window.__familyMapFirstFit = true;
        }
    }
    function renderList() {
        const root = $('map-location-list');
        if (!root) return;
        const all = [
            ...(active.people ? data.people : []).map(x => ({ ...x, layer: 'people', title: x.full_name })),
            ...(active.grave ? data.grave : []).map(x => ({ ...x, layer: 'grave', title: x.title })),
            ...(active.heritage ? data.heritage : []).map(x => ({ ...x, layer: 'heritage', title: x.title }))
        ];
        root.innerHTML = all.map(item => '<button type="button" class="map-list-item" data-layer="' + item.layer + '" data-id="' + escapeHtml(item._id || item.id) + '">' +
            '<span class="map-list-dot" style="--pin-color:' + layerColors[item.layer] + '"></span><span><strong>' + escapeHtml(item.title) + '</strong><small>' +
            escapeHtml(fmt(item) || 'Chưa khai báo địa chỉ') + '</small></span><em>' + (hasPoint(item) ? 'Đã định vị' : 'Chưa có GPS') + '</em></button>').join('') || '<p class="map-empty">Chưa có dữ liệu cho lớp đang chọn.</p>';
        root.querySelectorAll('.map-list-item').forEach(btn => btn.addEventListener('click', () => {
            const item = all.find(x => String(x._id || x.id) === btn.dataset.id && x.layer === btn.dataset.layer);
            if (!item) return;
            if (hasPoint(item)) map.setView([Number(item.latitude), Number(item.longitude)], 16, { animate: true });
            if (item.layer === 'people') selectMemberForGps(item);
            else openEditor(item, true);
        }));
    }
    function setEditorMode(mode, member = null) {
        const memberMode = mode === 'member';
        selectedMember = memberMode ? member : null;
        document.querySelectorAll('[data-map-feature-only]').forEach(el => { el.hidden = memberMode; });
        $('map-title').required = !memberMode;
        $('map-form-title').textContent = memberMode ? 'Bổ sung GPS cho thành viên' : (editing ? 'Cập nhật địa điểm' : 'Thêm địa điểm');
        $('map-save').textContent = memberMode ? 'Lưu tọa độ thành viên' : 'Lưu địa điểm';
        $('map-locate-me').textContent = memberMode ? 'Lấy GPS thiết bị' : 'Lấy vị trí thiết bị';
        $('map-delete').hidden = memberMode ? !(member && hasPoint(member)) : !editing;
        $('map-delete').textContent = memberMode ? 'Xóa tọa độ' : 'Xóa';
        $('map-member-context').hidden = !memberMode;
        $('map-member-context-name').textContent = memberMode ? member.full_name : '';
        $('map-member-context-id').textContent = memberMode ? 'ID: ' + member.id : '';
    }
    function openEditor(item = null, readonly = false) {
        selectedMember = null;
        editing = item && item.layer !== 'people' ? item : null;
        $('map-form').reset();
        setEditorMode('feature');
        $('map-form-title').textContent = editing ? 'Cập nhật địa điểm' : 'Thêm địa điểm';
        $('map-layer').value = editing?.layer || $('map-create-layer').value || 'grave';
        $('map-title').value = editing?.title || '';
        $('map-category').value = editing?.category || '';
        $('map-description').value = editing?.description || '';
        $('map-address').value = editing?.address || '';
        $('map-province').value = editing?.province_code || '';
        fillWardSelect($('map-ward'), editing?.province_code || '', editing?.ward_code || '');
        $('map-hamlet').value = editing?.hamlet || '';
        $('map-coordinate-hint').dataset.precision = editing?.location_precision || 'ward';
        $('map-latitude').value = editing?.latitude ?? '';
        $('map-longitude').value = editing?.longitude ?? '';
        $('map-save').hidden = !!readonly;
        $('map-delete').hidden = !editing || !!readonly;
        $('map-editor').hidden = false;
        $('map-editor').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
    function closeEditor() { $('map-editor').hidden = true; editing = null; selectedMember = null; $('map-member-search').value = ''; }

    function ensureMemberGpsTools() {
        if ($('map-member-tools')) return;
        const mapLayout = document.querySelector('.family-map-layout');
        if (!mapLayout) return;
        const section = document.createElement('section');
        section.id = 'map-member-tools';
        section.className = 'family-map-member-tools';
        section.innerHTML = '<h3>Định vị thành viên</h3>' +
            '<div class="family-map-member-search"><input id="map-member-search" type="search" placeholder="Nhập tên hoặc mã ID thành viên..." autocomplete="off" aria-label="Tìm thành viên để bổ sung GPS"><div id="map-member-results" class="family-map-member-results" hidden></div></div>';
        mapLayout.insertAdjacentElement('beforebegin', section);
        const style = document.createElement('style');
        style.id = 'family-map-member-tools-style';
        style.textContent = '.family-map-member-tools{margin:12px 0 0;padding:12px;border:1px solid var(--app-border,#334155);border-radius:14px;background:var(--app-panel,#172033)}.family-map-member-tools h3{margin:0 0 6px;color:var(--app-text,#e5e7eb)}.family-map-member-tools>p,.family-map-member-editor>p{margin:0 0 12px;color:var(--app-muted,#94a3b8);font-size:13px}.family-map-member-search{position:relative;max-width:560px}.family-map-member-search>input{width:100%;min-height:42px;padding:9px 12px;border:1px solid var(--app-border,#475569);border-radius:9px;background:var(--app-surface,#0f172a);color:var(--app-text,#e5e7eb)}.family-map-member-results{position:absolute;z-index:1200;top:calc(100% + 4px);left:0;right:0;max-height:280px;overflow:auto;border:1px solid var(--app-border,#475569);border-radius:10px;background:var(--app-panel,#1e293b);box-shadow:0 12px 30px #0004}.family-map-member-results[hidden],.family-map-member-editor[hidden]{display:none!important}.family-map-member-results button{display:flex;width:100%;flex-direction:column;gap:3px;padding:10px 12px;text-align:left;border:0;border-bottom:1px solid var(--app-border,#334155);background:transparent;color:var(--app-text,#e5e7eb);cursor:pointer}.family-map-member-results button:hover{background:var(--app-hover,#334155)}.family-map-member-results small,.family-map-selected-member span{color:var(--app-muted,#94a3b8);font-size:12px}.family-map-member-editor{margin-top:10px;padding:10px;border:1px solid var(--app-border,#475569);border-radius:10px}.family-map-selected-member{display:flex;justify-content:space-between;gap:12px;align-items:center;margin-bottom:12px}.family-map-member-editor .family-map-form-grid{max-width:1100px;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:8px}.family-map-member-editor .family-map-form-grid input,.family-map-member-editor .family-map-form-grid select{padding:7px 9px}.family-map-member-tools>p{margin-bottom:8px}.family-map-member-editor .family-map-actions{margin-top:8px}@media(max-width:640px){.family-map-selected-member{align-items:flex-start;flex-direction:column;gap:3px}.family-map-member-editor .family-map-actions{flex-wrap:wrap}}';
        document.head.appendChild(style);
    }

    async function loadAdministrativeDivisions() {
        if (adminDivisionsPromise) return adminDivisionsPromise;
        adminDivisionsPromise = fetch('/api/administrative-divisions', { headers: { Authorization: 'Bearer ' + token() } })
            .then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
            .then(p => { adminDivisions.provinces=p?.data?.province||[]; adminDivisions.wards=p?.data?.ward||[]; if(!adminDivisions.provinces.length||!adminDivisions.wards.length)throw new Error('Danh mục tỉnh/xã không hợp lệ'); return adminDivisions; })
            .catch(e => { adminDivisionsPromise=null; throw new Error(e.message || 'Không thể kết nối máy chủ để tải danh mục tỉnh/xã.'); });
        return adminDivisionsPromise;
    }
    function fillProvinceSelect(el,selected) {
        if(!el)return;
        el.innerHTML='<option value="">Chọn tỉnh / thành phố</option>'+adminDivisions.provinces.slice().sort((a,b)=>a.name_local.localeCompare(b.name_local,'vi')).map(x=>'<option value="'+escapeHtml(x.id)+'">'+escapeHtml(x.name_local)+'</option>').join('');
        el.value=selected||'';
    }
    function fillWardSelect(el,province,selected) {
        if(!el)return;
        const rows=adminDivisions.wards.filter(x=>String(x.parent_id)===String(province));
        el.disabled=!province;
        el.innerHTML='<option value="">'+(province?'Chọn xã / phường':'Chọn tỉnh trước')+'</option>'+rows.slice().sort((a,b)=>a.name_local.localeCompare(b.name_local,'vi')).map(x=>'<option value="'+escapeHtml(x.id)+'">'+escapeHtml(x.name_local)+'</option>').join('');
        el.value=selected||'';
    }
    function setAdminPoint(x) {
        if (!x || !Number.isFinite(Number(x.lat)) || !Number.isFinite(Number(x.lon))) return;
        const lat = Number(x.lat), lon = Number(x.lon);
        $('map-latitude').value = lat.toFixed(6);
        $('map-longitude').value = lon.toFixed(6);
        $('map-coordinate-hint').dataset.precision = 'ward';
        $('map-coordinate-hint').textContent = 'Tọa độ đại diện xã/phường ' + x.name_local + ' (định vị tương đối). Có thể bấm bản đồ để chỉnh chính xác.';
        ensureMap();
        map.setView([lat, lon], 12, { animate: true });
    }

    function renderMemberSearchResults() {
        const root = $('map-member-results');
        const query = $('map-member-search').value.trim().toLocaleLowerCase('vi');
        if (!query) { root.hidden = true; root.innerHTML = ''; return; }
        const matches = data.people.filter(member =>
            String(member.full_name || '').toLocaleLowerCase('vi').includes(query) ||
            String(member.id || '').toLocaleLowerCase('vi').includes(query)
        ).slice(0, 30);
        root.innerHTML = matches.map(member =>
            '<button type="button" data-map-member-id="' + escapeHtml(member.id) + '"><strong>' +
            escapeHtml(member.full_name) + '</strong><small>ID: ' + escapeHtml(member.id) +
            (hasPoint(member) ? ' · Đã có GPS' : ' · Chưa có GPS') + '</small></button>'
        ).join('') || '<p class="map-empty">Không tìm thấy thành viên phù hợp.</p>';
        root.hidden = false;
    }
    function selectMemberForGps(member) {
        editing = null;
        $('map-form').reset();
        setEditorMode('member', member);
        $('map-member-search').value = member.full_name + ' (ID: ' + member.id + ')';
        $('map-member-results').hidden = true;
        $('map-layer').value = 'grave';
        $('map-latitude').value = hasPoint(member) ? member.latitude : '';
        $('map-longitude').value = hasPoint(member) ? member.longitude : '';
        $('map-hamlet').value = member.gps_hamlet || '';
        $('map-coordinate-hint').textContent = hasPoint(member) ? (member.gps_precision === 'exact' ? 'Đã có tọa độ chính xác.' : 'Đang dùng tọa độ đại diện xã/phường (tương đối).') : 'Chọn tỉnh, xã/phường để định vị tương đối; nhập thôn nếu biết.';
        $('map-coordinate-hint').dataset.precision = member.gps_precision || 'ward';
        $('map-editor').hidden = false;
        loadAdministrativeDivisions().then(() => { fillProvinceSelect($('map-province'), member.gps_province_code || ''); fillWardSelect($('map-ward'), member.gps_province_code || '', member.gps_ward_code || ''); }).catch(error => window.showToast?.('Không tải được danh mục địa chỉ: '+error.message,'error'));
        $('map-editor').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        if (hasPoint(member)) map.setView([Number(member.latitude), Number(member.longitude)], 16, { animate: true });
    }
    function clearMemberSelection() {
        selectedMember = null;
        $('map-member-search').value = '';
        $('map-member-results').hidden = true;
        if ($('map-editor').hidden === false) closeEditor();
    }
    async function saveMemberCoordinates() {
        if (!selectedMember) return;
        const latitude = $('map-latitude').value.trim();
        const longitude = $('map-longitude').value.trim();
        if (!latitude || !longitude || !Number.isFinite(Number(latitude)) || !Number.isFinite(Number(longitude)) ||
            Number(latitude) < -90 || Number(latitude) > 90 || Number(longitude) < -180 || Number(longitude) > 180) {
            return window.showToast?.('Vui lòng nhập đủ vĩ độ (-90 đến 90) và kinh độ (-180 đến 180).', 'warning');
        }

        const province = $('map-province');
        const ward = $('map-ward');
        if (!province.value || !ward.value) {
            return window.showToast?.('Vui lòng chọn tỉnh/thành và xã/phường.', 'warning');
        }

        const button = $('map-save');
        const hint = $('map-coordinate-hint');
        const originalLabel = button.textContent;
        const id = String(selectedMember.id);
        const savedPoint = {
            latitude: Number(latitude),
            longitude: Number(longitude),
            gps_province: province.selectedOptions[0]?.textContent || '',
            gps_province_code: province.value,
            gps_ward: ward.selectedOptions[0]?.textContent || '',
            gps_ward_code: ward.value,
            gps_hamlet: $('map-hamlet').value.trim(),
            gps_precision: hint.dataset.precision === 'exact' ? 'exact' : 'ward'
        };

        button.disabled = true;
        button.textContent = 'Đang lưu…';
        button.setAttribute('aria-busy', 'true');
        hint.textContent = 'Đang gửi tọa độ lên máy chủ. Vui lòng chờ xác nhận…';
        hint.dataset.saveState = 'saving';

        try {
            await request('/members/' + encodeURIComponent(id) + '/location', {
                method: 'POST',
                body: JSON.stringify({
                    latitude: savedPoint.latitude,
                    longitude: savedPoint.longitude,
                    province: savedPoint.gps_province,
                    province_code: savedPoint.gps_province_code,
                    ward: savedPoint.gps_ward,
                    ward_code: savedPoint.gps_ward_code,
                    hamlet: savedPoint.gps_hamlet,
                    precision: savedPoint.gps_precision
                })
            });

            // Update local map data immediately; do not refetch every map layer.
            const updated = { ...selectedMember, ...savedPoint };
            data.people = data.people.map(item => String(item.id) === id ? updated : item);
            selectedMember = updated;
            renderMarkers();
            renderList();

            hint.textContent = 'Đã lưu tọa độ thành công. Ghim trên bản đồ đã được cập nhật.';
            hint.dataset.saveState = 'success';
            window.showToast?.('Đã lưu tọa độ GPS cho thành viên.', 'success');
        } catch (error) {
            hint.textContent = 'Lưu chưa thành công: ' + error.message;
            hint.dataset.saveState = 'error';
            window.showToast?.(error.message, 'error');
        } finally {
            button.disabled = false;
            button.textContent = originalLabel;
            button.removeAttribute('aria-busy');
        }
    }
    async function clearMemberCoordinates() {
        if (!selectedMember || !confirm('Xóa tọa độ GPS của thành viên này?')) return;
        try {
            const id = String(selectedMember.id);
            await request('/members/' + encodeURIComponent(id) + '/location', { method: 'DELETE' });
            await load();
            const updated = data.people.find(item => String(item.id) === id);
            if (updated) selectMemberForGps(updated);
            window.showToast?.('Đã xóa tọa độ GPS.', 'success');
        } catch (error) { window.showToast?.(error.message, 'error'); }
    }

    function bindEvents() {
        ensureMemberGpsTools();
        $('map-member-search').addEventListener('input', renderMemberSearchResults);
        loadAdministrativeDivisions().then(()=>fillProvinceSelect($('map-province'),'')).catch(e=>window.showToast?.('Không tải được danh mục địa chỉ: '+e.message,'error'));
        $('map-province').addEventListener('change',()=>{fillWardSelect($('map-ward'),$('map-province').value,'');const x=adminDivisions.provinces.find(v=>v.id===$('map-province').value);if(x)setAdminPoint(x);});
        $('map-ward').addEventListener('change',()=>{const x=adminDivisions.wards.find(v=>v.id===$('map-ward').value);if(x)setAdminPoint(x,false);});
        $('map-member-results').addEventListener('click', event => {
            const button = event.target.closest('[data-map-member-id]');
            if (!button) return;
            const member = data.people.find(item => String(item.id) === button.dataset.mapMemberId);
            if (member) selectMemberForGps(member);
            $('map-member-results').hidden = true;
        });
        document.querySelectorAll('[data-map-layer]').forEach(button => button.addEventListener('change', () => {
            active[button.value] = button.checked;
            renderMarkers(); renderList();
        }));
        $('map-create-layer').addEventListener('change', () => {});
        $('map-add-feature').addEventListener('click', () => openEditor());
        $('map-cancel').addEventListener('click', closeEditor);
        $('map-form').addEventListener('submit', async event => {
            event.preventDefault();
            if (selectedMember) return saveMemberCoordinates();
            const payload = {
                layer: $('map-layer').value, title: $('map-title').value, category: $('map-category').value,
                description: $('map-description').value, address: $('map-address').value,
                ward: $('map-ward').selectedOptions[0]?.textContent || '', ward_code: $('map-ward').value,
                province: $('map-province').selectedOptions[0]?.textContent || '', province_code: $('map-province').value,
                hamlet: $('map-hamlet').value, precision: $('map-coordinate-hint').dataset.precision || 'ward',
                latitude: $('map-latitude').value || null, longitude: $('map-longitude').value || null
            };
            try {
                await request(editing ? '/features/' + editing._id : '/features', { method: editing ? 'PUT' : 'POST', body: JSON.stringify(payload) });
                await load(); closeEditor(); window.showToast?.('Đã lưu địa điểm bản đồ.', 'success');
            } catch (error) { window.showToast?.(error.message, 'error'); }
        });
        $('map-delete').addEventListener('click', async () => {
            if (selectedMember) return clearMemberCoordinates();
            if (!editing || !confirm('Xóa địa điểm này khỏi bản đồ?')) return;
            try {
                await request('/features/' + editing._id, { method: 'DELETE' });
                await load(); closeEditor(); window.showToast?.('Đã xóa địa điểm.', 'success');
            } catch (error) { window.showToast?.(error.message, 'error'); }
        });
        $('map-locate-me').addEventListener('click', () => {
            if (!navigator.geolocation) return window.showToast?.('Thiết bị không hỗ trợ định vị.', 'warning');
            navigator.geolocation.getCurrentPosition(position => {
                const lat = position.coords.latitude.toFixed(6), lng = position.coords.longitude.toFixed(6);
                $('map-latitude').value = lat; $('map-longitude').value = lng;
                ensureMap(); map.setView([Number(lat), Number(lng)], 16);
                $('map-coordinate-hint').dataset.precision='exact'; $('map-coordinate-hint').textContent = selectedMember ? 'GPS thiết bị hiện tại. Chỉ lưu nếu đây đúng là vị trí cần ghi cho thành viên.' : 'Vị trí thiết bị hiện tại. Kiểm tra trước khi lưu.';
            }, error => window.showToast?.('Không lấy được vị trí: ' + error.message, 'error'), { enableHighAccuracy: true, timeout: 12000 });
        });
        $('map-refresh').addEventListener('click', load);
        loadAdministrativeDivisions().then(()=>fillProvinceSelect($('map-province'),'')).catch(()=>{});

    }
    function openEditorForItem(item) { openEditor(item, false); }
    async function load() {
        try {
            const [features, members] = await Promise.all([request('/features'), request('/members')]);
            data.grave = features.features.filter(x => x.layer === 'grave');
            data.heritage = features.features.filter(x => x.layer === 'heritage');
            data.people = members.members;
            renderMarkers(); renderList();
        } catch (error) {
            $('map-summary').textContent = error.message;
            window.showToast?.(error.message, 'error');
        }
    }
    document.addEventListener('DOMContentLoaded', () => {
        bindEvents();
        const sidebarButton = document.querySelector('[data-target="#family-map-tab"]');
        sidebarButton?.addEventListener('click', () => setTimeout(setTabVisible, 100));
        if (location.hash === '#family-map-tab') setTimeout(setTabVisible, 200);
    });
    window.openFamilyMap = () => { setTabVisible(); load(); };
    // Exposed only for editor button handlers; no implicit map mutations.
    window.openMapFeatureEditor = openEditorForItem;
    window.addEventListener('resize', () => map?.invalidateSize());
})();
