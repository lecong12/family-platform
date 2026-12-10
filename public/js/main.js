// Tenant header: requests carry the selected clan ID. The server verifies
// that it matches the clanId inside the signed, clan-scoped JWT.
(function installClanRequestHeader() {
    const nativeFetch = window.fetch.bind(window);
    window.fetch = function (input, init = {}) {
        const requestUrl = typeof input === 'string' ? input : input?.url || '';
        let pathname = '';
        try { pathname = new URL(requestUrl, window.location.origin).pathname; } catch (_) {}
        if (pathname.startsWith('/api/') && !pathname.startsWith('/api/platform/') && !pathname.startsWith('/api/auth/')) {
            const headers = new Headers(input instanceof Request ? input.headers : undefined);
            new Headers(init.headers || {}).forEach((value, key) => headers.set(key, value));
            try {
                const clanId = localStorage.getItem('activeClanId');
                if (clanId) headers.set('X-Clan-Id', clanId);
            } catch (_) {}
            init = { ...init, headers };
        }
        return nativeFetch(input, init);
    };
})();

async function ensureActiveClanWorkspace(token) {
    const response = await fetch('/api/platform/me/clans', { headers: { Authorization: 'Bearer ' + token } });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.success) throw new Error(data.message || 'Không thể xác định không gian dòng họ.');
    const clans = Array.isArray(data.clans) ? data.clans : [];

    // Super Admin enters the web app directly. If there is no active tenant
    // in the current token, establish a scoped session using the last-used clan
    // (or the first active clan) without showing the intermediate selector.
    if (data.isSuperAdmin) {
        const activeClans = clans.filter(clan => clan && clan.status === 'active');
        if (!activeClans.length) {
            window.location.replace('/platform.html');
            return false;
        }

        const payload = parseJwt(token);
        const scopedClanId = payload && payload.clanId ? String(payload.clanId) : '';
        const lastClanId = localStorage.getItem('activeClanId') || '';
        const target = activeClans.find(clan => String(clan._id) === scopedClanId)
            || activeClans.find(clan => String(clan._id) === lastClanId)
            || activeClans[0];

        if (scopedClanId && String(target._id) === scopedClanId) {
            localStorage.setItem('activeClanId', scopedClanId);
            localStorage.setItem('activeClanName', target.name || '');
            localStorage.setItem('userRole', payload.role || 'owner');
            localStorage.setItem('inputBranch', payload.inputBranch || '');
            return true;
        }

        const selected = await fetch('/api/platform/me/select-clan', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
            body: JSON.stringify({ clanId: String(target._id) })
        });
        const session = await selected.json().catch(() => ({}));
        if (!selected.ok || !session.success || !session.token) {
            throw new Error(session.message || 'Không thể thiết lập không gian dòng họ mặc định.');
        }

        localStorage.setItem('token', session.token);
        localStorage.setItem('activeClanId', String(target._id));
        localStorage.setItem('activeClanName', target.name || '');
        localStorage.setItem('userRole', session.role || 'owner');
        localStorage.setItem('inputBranch', session.inputBranch || '');
        return true;
    }
    if (!clans.length) {
        window.location.href = '/pending-access.html';
        return false;
    }

    const activeId = localStorage.getItem('activeClanId');
    const active = clans.find(clan => String(clan._id) === String(activeId));
    const target = active || (clans.length === 1 ? clans[0] : null);
    if (!target) {
        window.location.href = '/workspaces.html';
        return false;
    }

    // Do not trust localStorage for the tenant session. Request a new signed
    // token for this exact clan, and replace the previous unscoped token.
    const selected = await fetch('/api/platform/me/select-clan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
        body: JSON.stringify({ clanId: String(target._id) })
    });
    const session = await selected.json().catch(() => ({}));
    if (!selected.ok || !session.success || !session.token) {
        throw new Error(session.message || 'Không thể thiết lập phiên đăng nhập dòng họ.');
    }

    localStorage.setItem('token', session.token);
    localStorage.setItem('activeClanId', String(target._id));
    localStorage.setItem('activeClanName', target.name || '');
    localStorage.setItem('userRole', session.role || 'viewer');
    localStorage.setItem('inputBranch', session.inputBranch || '');
    return true;
}

function addClanWorkspaceSwitcher() {
    if (document.getElementById('clan-workspace-switcher')) return;

    // Super Admin switches tenants from a compact dropdown inside the web app.
    if (localStorage.getItem('platformRole') === 'super_admin') {
        const select = document.createElement('select');
        select.id = 'clan-workspace-switcher';
        select.setAttribute('aria-label', 'Chọn dòng họ');
        select.style.cssText = 'position:fixed;right:14px;bottom:14px;z-index:10000;max-width:min(280px,calc(100vw - 28px));border:1px solid #64748b;border-radius:999px;padding:10px 38px 10px 14px;background:#172554;color:#fff;font:600 13px system-ui;box-shadow:0 4px 16px #0003;cursor:pointer';
        const token = localStorage.getItem('token') || '';
        const currentClanId = localStorage.getItem('activeClanId') || '';
        const placeholder = document.createElement('option');
        placeholder.value = '';
        placeholder.textContent = 'Đang tải danh sách dòng họ…';
        select.appendChild(placeholder);
        document.body.appendChild(select);

        fetch('/api/platform/me/clans', { headers: { Authorization: 'Bearer ' + token } })
            .then(response => response.json().then(data => ({ response, data })))
            .then(({ response, data }) => {
                if (!response.ok || !data.success) throw new Error(data.message || 'Không thể tải danh sách dòng họ.');
                const clans = (Array.isArray(data.clans) ? data.clans : [])
                    .filter(clan => clan && clan.status === 'active');
                select.replaceChildren();
                clans.forEach(clan => {
                    const option = document.createElement('option');
                    option.value = String(clan._id);
                    option.textContent = clan.name || 'Dòng họ';
                    select.appendChild(option);
                });
                if (!clans.length) {
                    const empty = document.createElement('option');
                    empty.value = '';
                    empty.textContent = 'Chưa có dòng họ hoạt động';
                    select.appendChild(empty);
                    select.disabled = true;
                    return;
                }
                select.value = clans.some(clan => String(clan._id) === currentClanId)
                    ? currentClanId
                    : String(clans[0]._id);
            })
            .catch(error => {
                select.replaceChildren();
                const option = document.createElement('option');
                option.value = '';
                option.textContent = 'Không tải được danh sách dòng họ';
                select.appendChild(option);
                select.disabled = true;
                console.error('Không thể tải danh sách dòng họ cho Super Admin:', error);
            });

        select.addEventListener('change', async () => {
            const clanId = select.value;
            if (!clanId || clanId === currentClanId) return;
            select.disabled = true;
            try {
                const response = await fetch('/api/platform/me/select-clan', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + (localStorage.getItem('token') || '') },
                    body: JSON.stringify({ clanId })
                });
                const session = await response.json().catch(() => ({}));
                if (!response.ok || !session.success || !session.token) {
                    throw new Error(session.message || 'Không thể chuyển dòng họ.');
                }
                localStorage.setItem('token', session.token);
                localStorage.setItem('activeClanId', clanId);
                localStorage.setItem('activeClanName', session.clan?.name || select.selectedOptions[0]?.textContent || '');
                localStorage.setItem('userRole', session.role || 'owner');
                localStorage.setItem('inputBranch', session.inputBranch || '');
                window.location.reload();
            } catch (error) {
                alert(error.message || 'Không thể chuyển dòng họ.');
                select.value = currentClanId;
                select.disabled = false;
            }
        });
        return;
    }

    const button = document.createElement('button');
    button.id = 'clan-workspace-switcher';
    button.type = 'button';
    button.textContent = 'Dòng họ: ' + (localStorage.getItem('activeClanName') || 'Đang chọn') + ' · Đổi';
    button.style.cssText = 'position:fixed;right:14px;bottom:14px;z-index:10000;border:1px solid #64748b;border-radius:999px;padding:9px 14px;background:#172554;color:#fff;font:600 13px system-ui;box-shadow:0 4px 16px #0003;cursor:pointer;max-width:calc(100vw - 28px)';
    button.addEventListener('click', () => { window.location.href = '/workspaces.html'; });
    document.body.appendChild(button);
}


// Biến toàn cục lưu danh sách thành viên
let allMembers = [];
let hasLoadedMembers = false;
let dashboardRenderVersion = 0;
let chartLoadScheduled = false;
let siteVisitCount = null;
let siteVisitIncrementPromise = null;
let siteVisitCountLoading = false;
let appVersionLoadPromise = null;
let currentDisplayedMembers = []; // Biến lưu danh sách đang hiển thị để xuất PDF
let chartInstances = {};
const scriptPromises = new Map();
let currentGenerationFilter = null;
let currentBranchFilter = null;
let activityCursor = null;
let memberImageBatchEntries = [];
let memberImageBatchObjectUrls = [];
let memberImageBatchInFlight = false;

// Biến trạng thái để biết đang Thêm hay Sửa
let currentEditingId = null;
let memberMutationInFlight = false;
let postMutationInFlight = false;
const postDeletionsInFlight = new Set();
let postsLastLoadedAt = 0;
let postsRenderedCacheKey = null;
let postsLoadInFlight = false;
let postsLoadVersion = 0;
const postDetailsCache = new Map();
let postSummariesById = new Map();
let viewPostRequestVersion = 0;
let archiveItems = [];
let currentArchiveItemId = null;
let archiveMutationInFlight = false;

// Biến quản lý phân trang
let pagination = {
    currentPage: 1,
    itemsPerPage: window.matchMedia('(max-width: 768px)').matches ? 12 : 48,
    data: []
};

// Tự đổi số thẻ mỗi trang khi chuyển giữa màn hình mobile và máy tính.
const membersPageSizeMedia = window.matchMedia('(max-width: 768px)');
if (membersPageSizeMedia.addEventListener) {
    membersPageSizeMedia.addEventListener('change', () => {
        if (Array.isArray(pagination.data) && pagination.data.length) renderPagination();
    });
} else if (membersPageSizeMedia.addListener) {
    membersPageSizeMedia.addListener(() => {
        if (Array.isArray(pagination.data) && pagination.data.length) renderPagination();
    });
}

function hasMemberDeathDate(member) {
    const deathDate = String(member?.death_date ?? '').trim();
    return deathDate !== '' && deathDate !== '0';
}

function isMemberDeceased(member) {
    const isDeadByFlag = member?.is_live === 0 ||
        member?.is_live === '0' ||
        member?.is_live === false ||
        member?.is_alive === 0 ||
        member?.is_alive === '0' ||
        member?.is_alive === false;
    return hasMemberDeathDate(member) || isDeadByFlag;
}

function toggleMemberDeathDate() {
    const isAlive = document.querySelector('input[name="m-is-live"]:checked')?.value === '1';
    const deathDateGroup = document.getElementById('m-death-date-group');
    const birthDeathRow = document.getElementById('m-birth-death-row');
    if (!deathDateGroup || !birthDeathRow) return;

    deathDateGroup.style.display = isAlive ? 'none' : '';
    birthDeathRow.querySelector('.form-group').style.flex = isAlive ? '1 1 100%' : '';
    if (isAlive) {
        document.getElementById('m-death').value = '';
        ['m-death-day','m-death-month','m-death-year','m-anniv-day','m-anniv-month'].forEach(id => { const el=document.getElementById(id); if(el) el.value=''; });
        ['m-death-leap','m-anniv-leap'].forEach(id => { const el=document.getElementById(id); if(el) el.checked=false; });
        const mode=document.getElementById('m-death-calendar'); if(mode) mode.value='lunar';
        familyLunarPreview('m-death');
    }
}

// --- THÊM MỚI: CẤU HÌNH API URL TỰ ĐỘNG (FIX LỖI KẾT NỐI) ---
let API_URL = '';
{
    const protocol = window.location.protocol;
    const port = window.location.port;

    // LOGIC ĐƠN GIẢN HÓA:
    // Nếu chạy file trực tiếp (file:) HOẶC chạy trên cổng Live Server (5500, 5501...)
    // Thì ép buộc trỏ về localhost:3000
    if (protocol === 'file:' || (port && port !== '3000')) {
        API_URL = 'http://localhost:3000';
        console.log('🔧 DEV MODE: Đang kết nối tới ' + API_URL);
    } else {
        // Trường hợp Production hoặc chạy đúng port 3000 (cùng nguồn)
        API_URL = ''; 
        console.log('🌍 PROD MODE: Kết nối cùng nguồn (Same Origin)');
    }
}

// --- Bổ sung: Hàm giải mã Token để lấy quyền chính xác từ Server ---
function parseJwt(token) {
    try {
        const base64Url = token.split('.')[1];
        const base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/');
        const jsonPayload = decodeURIComponent(window.atob(base64).split('').map(function(c) {
            return '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2);
        }).join(''));
        return JSON.parse(jsonPayload);
    } catch (e) { return null; }
}

// --- Bổ sung: Hàm kiểm tra quyền Admin ---
const isAdmin = () => {
    const role = localStorage.getItem('userRole');
    return role === 'admin' || role === 'owner';
};

// --- Bổ sung: Hàm kiểm tra quyền Owner (Chủ sở hữu) ---
const isOwner = () => {
    const role = localStorage.getItem('userRole');
    return role === 'owner';
};

const getInputBranch = () => {
    const branch = localStorage.getItem('inputBranch');
    if (['1', '2', '3', '4'].includes(branch)) return branch;

    const legacyBranchRole = /^branch_([1-4])$/.exec(localStorage.getItem('userRole') || '');
    return legacyBranchRole ? legacyBranchRole[1] : null;
};

function initializeGenealogyAssistant() {
    const root = document.getElementById('genealogy-assistant');
    const toggle = document.getElementById('genealogy-assistant-toggle');
    const panel = document.getElementById('genealogy-assistant-panel');
    const close = document.getElementById('genealogy-assistant-close');
    const form = document.getElementById('genealogy-assistant-form');
    const input = document.getElementById('genealogy-assistant-input');
    const messages = document.getElementById('genealogy-assistant-messages');
    if (!root || !toggle || !panel || !close || !form || !input || !messages) return;

    const setOpen = isOpen => {
        panel.hidden = !isOpen;
        toggle.setAttribute('aria-expanded', String(isOpen));
        toggle.setAttribute('aria-label', isOpen ? 'Đóng trợ lý ChatGPT gia phả' : 'Mở trợ lý ChatGPT gia phả');
        if (isOpen) input.focus();
    };
    const addMessage = (text, role, className = '') => {
        const message = document.createElement('div');
        message.className = `genealogy-assistant-message ${role}${className ? ` ${className}` : ''}`;
        message.textContent = text;
        messages.appendChild(message);
        messages.scrollTop = messages.scrollHeight;
        return message;
    };

    toggle.addEventListener('click', () => setOpen(panel.hidden));
    close.addEventListener('click', () => setOpen(false));
    messages.addEventListener('click', event => {
        const suggestion = event.target.closest('.genealogy-assistant-suggestions button');
        if (!suggestion) return;
        input.value = suggestion.textContent.trim();
        form.requestSubmit();
    });

    form.addEventListener('submit', async event => {
        event.preventDefault();
        const question = input.value.trim();
        if (!question) return;

        addMessage(question, 'user');
        input.value = '';
        input.disabled = true;
        const submitButton = form.querySelector('button[type="submit"]');
        if (submitButton) submitButton.disabled = true;
        const waitingMessage = addMessage('Đang tra cứu dữ liệu gia phả...', 'assistant', 'loading');

        try {
            const token = localStorage.getItem('token');
            const response = await fetch(`${API_URL}/api/assistant/query`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${token}`
                },
                body: JSON.stringify({ question })
            });
            const data = await response.json();
            if (!response.ok) throw new Error(data.message || 'Không thể tra cứu gia phả.');
            waitingMessage.textContent = data.mode === 'openai'
                ? `ChatGPT: ${data.answer}`
                : data.answer;
            waitingMessage.classList.remove('loading');
        } catch (error) {
            console.error('Lỗi tra cứu trợ lý gia phả:', error);
            waitingMessage.textContent = error.message || 'Không thể tra cứu lúc này. Vui lòng thử lại.';
            waitingMessage.classList.remove('loading');
            waitingMessage.classList.add('error');
        } finally {
            input.disabled = false;
            if (submitButton) submitButton.disabled = false;
            input.focus();
            messages.scrollTop = messages.scrollHeight;
        }
    });
}

// --- CHẾ ĐỘ GIAO DIỆN TỐI / SÁNG (DARK / LIGHT MODE) ---
function isDarkModeActive() {
    try {
        return document.documentElement.classList.contains('dark-mode') ||
               (document.body && document.body.classList.contains('dark-mode')) ||
               localStorage.getItem('theme') === 'dark';
    } catch (e) {
        return false;
    }
}
window.isDarkModeActive = isDarkModeActive;

function updateHeaderThemeButtonUI(isDark) {
    const headerBtn = document.getElementById('headerThemeToggle');
    if (!headerBtn) return;
    const icon = headerBtn.querySelector('i');
    if (icon) {
        icon.className = isDark ? 'fas fa-sun' : 'fas fa-moon';
    }
    const label = isDark ? 'Chuyển sang Giao diện Sáng' : 'Chuyển sang Giao diện Tối';
    headerBtn.title = label;
    headerBtn.setAttribute('aria-label', label);
    headerBtn.setAttribute('aria-pressed', String(isDark));
}

function applyTheme(theme) {
    const isDark = theme === 'dark';
    if (isDark) {
        document.documentElement.classList.add('dark-mode');
        if (document.body) document.body.classList.add('dark-mode');
    } else {
        document.documentElement.classList.remove('dark-mode');
        if (document.body) document.body.classList.remove('dark-mode');
    }
    try {
        localStorage.setItem('theme', theme);
    } catch (e) {}

    updateHeaderThemeButtonUI(isDark);
}
window.applyTheme = applyTheme;

function toggleDarkMode() {
    const isCurrentlyDark = isDarkModeActive();
    const newTheme = isCurrentlyDark ? 'light' : 'dark';
    applyTheme(newTheme);
}
window.toggleDarkMode = toggleDarkMode;

function initTheme() {
    let savedTheme = 'dark';
    try {
        const storedTheme = localStorage.getItem('theme');
        if (storedTheme === 'light' || storedTheme === 'dark') {
            savedTheme = storedTheme;
        }
    } catch (e) {}
    applyTheme(savedTheme);
}
window.initTheme = initTheme;

// Kích hoạt ngay khi script chạy
initTheme();

// 1. Khởi tạo khi trang tải xong
document.addEventListener('DOMContentLoaded', async () => {
    initTheme();
    // FIX: Kiểm tra an toàn cho localStorage (tránh lỗi trên Safari Private Mode)
    let token, userName, userRole;
    try {
        token = localStorage.getItem('token');
        userName = localStorage.getItem('userName');
        userRole = localStorage.getItem('userRole');
    } catch (e) {
        console.warn('Không thể truy cập localStorage (có thể do chế độ Ẩn danh)');
    }

    if (!token) {
        console.log("🔒 Chưa đăng nhập, chuyển hướng về Login...");
        window.location.href = '/login.html';
        return;
    }

    try {
        const workspaceReady = await ensureActiveClanWorkspace(token);
        if (!workspaceReady) return;
    } catch (error) {
        console.error('Không thể khởi tạo không gian dòng họ:', error);
        alert(error.message || 'Không thể khởi tạo không gian dòng họ.');
        return;
    }

    // --- FIX: Tự động cập nhật quyền từ Token nếu localStorage bị sai ---
    const payload = parseJwt(token);
    if (payload && payload.role) {
        // Nếu quyền trong Token khác với quyền đang lưu, cập nhật ngay
        if (userRole !== payload.role) {
            console.log(`🔄 Cập nhật quyền từ Token: ${userRole} -> ${payload.role}`);
            userRole = payload.role;
            localStorage.setItem('userRole', userRole);
        }
        if (payload.username) {
            userName = payload.username;
            localStorage.setItem('userName', userName);
        }
        if (payload.inputBranch !== undefined) {
            localStorage.setItem('inputBranch', payload.inputBranch || '');
        }
    }

    // ensureActiveClanWorkspace may have exchanged an unscoped/expired token
    // for a newly signed token bound to the selected clan. Use that token
    // for every request and role check in the remainder of this bootstrap.
    token = localStorage.getItem('token') || token;
    userRole = localStorage.getItem('userRole') || userRole;

    addClanWorkspaceSwitcher();
    renderDashboardTab();
    loadContributionRequests();
    initializeGenealogyAssistant();

    // Ưu tiên tên hiển thị trong hồ sơ; username Google chỉ là phương án dự phòng.
    let accountDisplayName = '';
    try {
        const meResponse = await fetch('/api/auth/me', { headers: { Authorization: 'Bearer ' + token } });
        const meData = await meResponse.json().catch(() => ({}));
        if (meResponse.ok && meData.success) {
            accountDisplayName = String(meData.user?.displayName || '').trim();
            if (accountDisplayName) localStorage.setItem('displayName', accountDisplayName);
            else localStorage.removeItem('displayName');
        }
    } catch (error) { console.warn('Không thể tải tên hiển thị tài khoản:', error); }
    const headerName = accountDisplayName || localStorage.getItem('displayName') || userName || 'User';
    if (document.querySelector('.user-name')) document.querySelector('.user-name').textContent = headerName;

    const editAccountNameButton = document.getElementById('editAccountName');
    if (editAccountNameButton) editAccountNameButton.addEventListener('click', async () => {
        const currentName = document.querySelector('.user-name')?.textContent || '';
        const proposedName = window.prompt('Nhập tên hiển thị muốn sử dụng:', currentName);
        if (proposedName === null) return;
        const displayName = proposedName.trim();
        if (!displayName || displayName.length > 80) return alert('Tên hiển thị phải có từ 1 đến 80 ký tự.');
        editAccountNameButton.disabled = true;
        try {
            const response = await fetch('/api/auth/me/display-name', {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
                body: JSON.stringify({ displayName })
            });
            const result = await response.json().catch(() => ({}));
            if (!response.ok || !result.success) throw new Error(result.message || 'Không thể cập nhật tên.');
            localStorage.setItem('displayName', result.user.displayName);
            const nameElement = document.querySelector('.user-name');
            if (nameElement) nameElement.textContent = result.user.displayName;
            alert('Đã cập nhật tên hiển thị.');
        } catch (error) { alert(error.message || 'Không thể cập nhật tên hiển thị.'); }
        finally { editAccountNameButton.disabled = false; }
    });
    if (document.querySelector('.user-role')) {
        let roleText = 'Người xem';
        if (userRole === 'owner') roleText = 'Chủ sở hữu';
        else if (userRole === 'admin') roleText = 'Quản trị viên';
        else if (getInputBranch()) roleText = getInputBranchDisplayName(getInputBranch());
        
        document.querySelector('.user-role').textContent = roleText;
    }
    
    // FIX: Nếu là khách (Viewer), đổi tiêu đề trang để bỏ chữ "Quản lý"
    if (!isAdmin()) {
        document.title = "Gia phả Họ Lê Công";
        const headerTitle = document.querySelector('.header-info h1');
        if (headerTitle) headerTitle.innerHTML = "Gia phả Họ Lê Công<br>Thôn Linh An, xã Nam Cửa Việt, tỉnh Quảng Trị";
    }

    const childMemberClickTimers = new WeakMap();

    // --- FIX: Gắn sự kiện Đăng xuất bằng Event Delegation (Chắc chắn hoạt động 100%) ---
    document.addEventListener('click', (e) => {
        // Kiểm tra nếu click vào nút đăng xuất hoặc icon bên trong nó
        const btn = e.target.closest('.btn-logout') || e.target.closest('#btn-logout') || e.target.closest('[onclick="logout()"]');
        if (btn) {
            e.preventDefault();
            e.stopPropagation(); // Ngăn chặn các sự kiện khác
            console.log("👋 Đang đăng xuất...");
            logout();
        }

        const childMemberLink = e.target.closest('.child-member-edit-target');
        if (childMemberLink) {
            e.preventDefault();
            const existingTimer = childMemberClickTimers.get(childMemberLink);
            if (existingTimer) {
                clearTimeout(existingTimer);
                childMemberClickTimers.delete(childMemberLink);
                return;
            }
            childMemberClickTimers.set(childMemberLink, setTimeout(() => {
                childMemberClickTimers.delete(childMemberLink);
                if (childMemberLink.dataset.jumpTarget === 'branch') {
                    window.jumpToBranchMember(childMemberLink.dataset.memberId);
                } else {
                    window.jumpToLineageMember(childMemberLink.dataset.memberId);
                }
            }, 350));
        }
    });


    const memberModalObserver = new MutationObserver(() => {
        const modal = document.getElementById('add-member-modal');
        const isOpen = Boolean(modal && modal.style.display !== 'none');
        document.body.classList.toggle('member-edit-modal-open', isOpen);
    });
    const memberModalTarget = document.getElementById('add-member-modal');
    if (memberModalTarget) {
        memberModalObserver.observe(memberModalTarget, { attributes: true, attributeFilter: ['style'] });
    }

    // --- FIX MẠNH TAY: Chèn CSS để ẩn triệt để các nút quản trị nếu là khách ---
    // Cách này mạnh hơn việc tìm và xóa element vì nó chặn hiển thị ngay từ cấp độ CSS
    // FIX: Cho phép Trưởng phái (isBranch) thấy nút Thêm
    const isBranch = !!getInputBranch();
    if (!isAdmin() && !isBranch) {
        const style = document.createElement('style');
        style.id = 'guest-css-override';
        style.innerHTML = `
            /* Ẩn nút Viết bài mới (Target bằng ID, Class và Onclick) */
            #btn-create-post, .btn-create-post, button[onclick="openCreatePostModal()"],
            /* Ẩn nút Thêm thành viên */
            #members-tab .btn-add, .btn-add-member, button[onclick="openAddModal()"],
            /* Ẩn các nút Sửa/Xóa bài viết */
            .btn-edit, .btn-delete,
            /* Ẩn các thẻ cài đặt quản trị */
            .settings-card[onclick="syncGoogleSheets()"], 
            .settings-card[onclick="openUserManagementModal()"] {
                display: none !important;
            }
        `;
        document.head.appendChild(style);
        console.log('🔒 Đã kích hoạt chế độ Khách: Ẩn toàn bộ nút quản trị bằng CSS.');
    }

    // Sắp xếp menu và tạo pane một lần để tránh trùng mục khi khởi tạo.
    const tabsContainer = document.querySelector('.tabs-container');
    const mainContent = document.querySelector('.main-content');
    if (tabsContainer && mainContent) {
        const activeTabTarget = tabsContainer.querySelector('.tab-btn.active')?.dataset.target
            || '#dashboard-tab';
        const menuItems = [
            { target: '#dashboard-tab', icon: 'bi bi-grid-1x2', label: 'Tổng quan', group: 'main' },
            { target: '#members-tab', icon: 'bi bi-people', label: 'Thành viên', group: 'main' },
            { target: '#relations-tab', icon: 'bi bi-diagram-3', label: 'Tra cứu', group: 'main' },
            { target: '#tree-tab', icon: 'bi bi-diagram-3', label: 'Phả đồ', group: 'main' },
            { target: '#genealogy-tab', icon: 'bi bi-diagram-2', label: 'Phả hệ', group: 'main' },
            { target: '#family-map-tab', icon: 'bi bi-geo-alt', label: 'Bản đồ', group: 'main' },
            { target: '#family-calendar-tab', icon: 'bi bi-calendar3', label: 'Lịch âm', group: 'main' },
            { target: '#posts-tab', icon: 'bi bi-megaphone', label: 'Bản tin', group: 'main' },
            { target: '#branches-tab', icon: 'bi bi-signpost-split', label: 'Chi phái', group: 'extended' },
            { target: '#member-data-table-tab', icon: 'bi bi-table', label: 'Dữ liệu', group: 'extended' },
            { target: '#archive-tab', icon: 'bi bi-archive', label: 'Tư liệu', group: 'extended' },
            { target: '#contributions-tab', icon: 'bi bi-inbox', label: 'Đóng góp', group: 'extended' },
            { target: '#family-print-tab', icon: 'bi bi-printer', label: 'In Phả đồ', group: 'main' },
            { target: '#book-tab', icon: 'bi bi-journal-bookmark', label: 'Phục lục Phụ ý', group: 'main' },
            { target: '#data-management-tab', icon: 'bi bi-shield-check', label: 'Nhật ký & Sao lưu', group: 'extended' },
            { target: '#settings-tab', icon: 'bi bi-gear', label: 'Cài đặt', group: 'main' }
        ];

        for (const item of menuItems) {
            const paneId = item.target.slice(1);
            let pane = document.getElementById(paneId);
            if (!pane) {
                pane = document.createElement('div');
                pane.id = paneId;
                pane.className = 'tab-content';
                mainContent.appendChild(pane);
            }

            let button = tabsContainer.querySelector(`.tab-btn[data-target="${item.target}"]`);
            if (!button) {
                button = document.createElement('button');
                button.type = 'button';
                button.className = 'tab-btn';
                button.dataset.target = item.target;
                button.innerHTML = `<i class="${item.icon}" aria-hidden="true"></i><span>${item.label}</span>`;
            } else {
                button.classList.remove('active');
                const labelElement = button.querySelector('span');
                if (labelElement) labelElement.textContent = item.label;
                const buttonsWithTarget = tabsContainer.querySelectorAll(`.tab-btn[data-target="${item.target}"]`);
                buttonsWithTarget.forEach((duplicate, index) => {
                    if (index > 0) duplicate.remove();
                });
            }
            tabsContainer.appendChild(button);
        }

        tabsContainer.querySelectorAll('.tab-btn').forEach(button => {
            if (!menuItems.some(item => item.target === button.dataset.target)) button.remove();
        });

        let extendedGroup = tabsContainer.querySelector('#extendedMenuGroup');
        if (!extendedGroup) {
            extendedGroup = document.createElement('div');
            extendedGroup.id = 'extendedMenuGroup';
            extendedGroup.className = 'app-sidebar-extended';
        }
        let extendedToggle = tabsContainer.querySelector('#extendedMenuToggle');
        if (!extendedToggle) {
            extendedToggle = document.createElement('button');
            extendedToggle.type = 'button';
            extendedToggle.id = 'extendedMenuToggle';
            extendedToggle.className = 'app-sidebar-extended-toggle';
            extendedToggle.innerHTML = '<i class="bi bi-grid" aria-hidden="true"></i><span>Mở rộng</span><i class="bi bi-chevron-down app-sidebar-extended-chevron" aria-hidden="true"></i>';
            extendedToggle.setAttribute('aria-controls', 'extendedMenuGroup');
        }
        const extendedTargets = menuItems.filter(item => item.group === 'extended').map(item => item.target);
        extendedTargets.forEach(target => {
            const button = tabsContainer.querySelector(`.tab-btn[data-target="${target}"]`);
            if (button) extendedGroup.appendChild(button);
        });
        const activeIsExtended = extendedTargets.includes(activeTabTarget);
        const wasExpanded = extendedToggle.getAttribute('aria-expanded') === 'true';
        extendedGroup.hidden = !(activeIsExtended || wasExpanded);
        extendedToggle.setAttribute('aria-expanded', String(!extendedGroup.hidden));
        extendedToggle.classList.toggle('has-active', activeIsExtended);
        extendedToggle.onclick = () => {
            const expanded = extendedToggle.getAttribute('aria-expanded') === 'true';
            extendedToggle.setAttribute('aria-expanded', String(!expanded));
            extendedGroup.hidden = expanded;
        };
        // Gắn nhóm vào menu trước, sau đó chèn nút Mở rộng ngay phía trên.
        if (extendedGroup.parentElement !== tabsContainer) tabsContainer.appendChild(extendedGroup);
        tabsContainer.insertBefore(extendedToggle, extendedGroup);

        const activeButton = tabsContainer.querySelector(`.tab-btn[data-target="${activeTabTarget}"]`)
            || tabsContainer.querySelector('.tab-btn');
        activeButton?.classList.add('active');
        const activePane = document.querySelector(activeButton?.dataset.target || '#dashboard-tab');
        if (activePane) {
            document.querySelectorAll('.tab-content').forEach(pane => pane.classList.remove('active'));
            activePane.classList.add('active');
        }
    }

    if (tabsContainer && !tabsContainer.classList.contains('app-sidebar-nav')
        && !tabsContainer.previousElementSibling?.classList.contains('tabs-container-spacer')) {
        const spacer = document.createElement('div');
        spacer.className = 'tabs-container-spacer';
        tabsContainer.before(spacer);

        const updateFixedTabs = () => {
            const tabsTop = spacer.getBoundingClientRect().top + window.scrollY;
            const shouldFix = window.scrollY >= tabsTop;
            tabsContainer.classList.toggle('is-fixed', shouldFix);
            spacer.style.height = shouldFix ? `${tabsContainer.offsetHeight}px` : '0px';
        };

        window.addEventListener('scroll', updateFixedTabs, { passive: true });
        window.addEventListener('resize', updateFixedTabs);
        updateFixedTabs();
    }

    // Khởi tạo giao diện tab
    initTabs();

    // Tải dữ liệu và khởi tạo bản đồ khi người dùng mở tab Bản đồ.
    document.querySelector('.tab-btn[data-target="#family-map-tab"]')?.addEventListener('click', () => {
        window.openFamilyMap?.();
    });

    // Chọn tab Thành viên làm tab mặc định khi tải trang.
    document.querySelectorAll('.tab-btn').forEach(btn => btn.classList.remove('active'));
    document.querySelectorAll('.tab-content').forEach(content => content.classList.remove('active'));

    const membersTabButton = document.querySelector('.tab-btn[data-target="#members-tab"]');
    const membersTabContent = document.querySelector('#members-tab');
    if (membersTabButton && membersTabContent) {
        membersTabButton.classList.add('active');
        membersTabContent.classList.add('active');
    }

    scheduleAfterFirstPaint(() => {
        loadAndRenderAll();
        loadPosts();
    });

    // Khởi tạo form bài viết (chèn input ảnh)
    initPostForm();

    // Tăng lượt truy cập hệ thống
    siteVisitIncrementPromise = fetch(`${API_URL}/api/stats/visit?increment=true`, {
        headers: { 'Authorization': `Bearer ${token}` }
    })
        .then(async response => {
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            const data = await response.json();
            if (!data.success) throw new Error(data.message || 'Không thể cập nhật lượt truy cập.');
            siteVisitCount = data.count;
            renderSiteVisitCount();
            return data.count;
        })
        .catch(error => {
            console.error("Lỗi tăng visit:", error);
            return null;
        });

});

function scheduleAfterFirstPaint(callback) {
    requestAnimationFrame(() => requestAnimationFrame(callback));
}

// 2. Hàm tải dữ liệu từ Server
async function loadMembers() {
    try {
        // Hiển thị trạng thái đang tải (nếu có element status)
        const statusEl = document.getElementById('loading-status');
        if (statusEl) statusEl.style.display = 'block';

        const token = localStorage.getItem('token');
        // FIX: Thêm timestamp để tránh cache trình duyệt (lỗi không cập nhật dữ liệu sau khi sửa)
        const res = await fetch(`${API_URL}/api/members?t=${new Date().getTime()}`, {
            headers: { 'Authorization': `Bearer ${token}` }
        });
        
        // Kiểm tra nếu server trả về HTML (lỗi 404/500) thay vì JSON
        const contentType = res.headers.get("content-type");
        if (!contentType || !contentType.includes("application/json")) {
            const text = await res.text();
            throw new Error("Server lỗi (trả về HTML): " + text.substring(0, 100) + "...");
        }

        if (!res.ok) {
            const errData = await res.json();
            if (res.status === 401) {
                console.warn("🔒 Token hết hạn hoặc không hợp lệ.");
                logout(); // Gọi hàm đăng xuất chuẩn
                return;
            }
            throw new Error(errData.error || errData.message || "Lỗi tải dữ liệu từ server");
        }

        allMembers = await res.json();
        window.currentFamilyData = allMembers;
        hasLoadedMembers = true;
        console.log(`✅ Đã tải ${allMembers.length} thành viên từ Server.`);
        
        // Lưu dữ liệu vào Cache để lần sau refresh không bị mất
        localStorage.setItem('familyData', JSON.stringify(allMembers));
        
        renderData(allMembers);

    } catch (err) {
        console.error('Lỗi tải dữ liệu:', err);
        alert('⚠️ Hệ thống báo lỗi: ' + err.message); // Hiển thị lỗi cho người dùng thấy
    } finally {
        const statusEl = document.getElementById('loading-status');
        if (statusEl) statusEl.style.display = 'none';
    }
}

async function loadAndRenderAll() {
    // --- TỐI ƯU HÓA TỐC ĐỘ TẢI TRANG ---
    // 1. Thử tải dữ liệu từ cache (localStorage) trước
    try {
        const cachedData = localStorage.getItem('familyData');
        if (cachedData) {
            console.log('⚡️ Tìm thấy dữ liệu trong cache, đang render...');
            allMembers = JSON.parse(cachedData);
            window.currentFamilyData = allMembers;
            hasLoadedMembers = true;
            renderData(allMembers); // Render ngay lập tức với dữ liệu cũ
        }
    } catch (e) {
        console.warn('Lỗi đọc cache:', e);
        localStorage.removeItem('familyData'); // Xóa cache nếu bị lỗi
    }

    // 2. Luôn luôn gọi API để lấy dữ liệu mới nhất ở chế độ nền.
    // Hàm loadMembers() sẽ tự động render lại khi có dữ liệu mới.
    await loadMembers();
}

function initTabs() {
    const tabButtons = document.querySelectorAll('.tab-btn');
    const tabContents = document.querySelectorAll('.tab-content');
    const homeBackButton = document.getElementById('homeBackButton');
    const dashboardButton = document.querySelector('.tab-btn[data-target="#dashboard-tab"]');

    if (homeBackButton && dashboardButton) {
        homeBackButton.hidden = dashboardButton.classList.contains('active');
        homeBackButton.addEventListener('click', () => dashboardButton.click());
    }

    tabButtons.forEach(button => {
        button.addEventListener('click', () => {
            if (button.closest('#extendedMenuGroup')) {
                const toggle = document.getElementById('extendedMenuToggle');
                const group = document.getElementById('extendedMenuGroup');
                if (toggle && group) {
                    toggle.setAttribute('aria-expanded', 'true');
                    group.hidden = false;
                    toggle.classList.add('has-active');
                }
            }
            // Tắt active cho tất cả
            tabButtons.forEach(btn => btn.classList.remove('active'));
            tabContents.forEach(content => content.classList.remove('active'));

            // Kích hoạt tab được click
            button.classList.add('active');
            const targetId = button.dataset.target;
            document.body.classList.toggle('tree-tab-active', targetId === '#tree-tab');
            if (homeBackButton) homeBackButton.hidden = targetId === '#dashboard-tab';
            const targetContent = document.querySelector(targetId);
            if (targetContent) {
                targetContent.classList.add('active');
            }

            // Render nội dung cho tab tương ứng
            switch(targetId) {
                case '#dashboard-tab':
                    renderDashboardTab();
                    break;
                case '#tree-tab':
                    if (typeof window.prepareDefaultTreeView === 'function') {
                        window.prepareDefaultTreeView();
                    } else if (typeof window.showTreePhotosByDefault === 'function') {
                        window.showTreePhotosByDefault();
                    }
                    const generationSelect = document.getElementById('tree-gen-limit');
                    if (generationSelect) {
                        generationSelect.value = '0';
                    }
                    loadScript('https://d3js.org/d3.v7.min.js')
                        .then(() => {
                            if (document.querySelector('#tree-tab.active')) renderTreeTab();
                        })
                        .catch(error => {
                            console.error('Không thể tải thư viện vẽ cây:', error);
                            const treeContainer = document.getElementById('tree-canvas');
                            if (treeContainer) treeContainer.innerHTML = '<p style="text-align:center; color:#b91c1c; padding:24px;">Không thể tải thư viện vẽ cây. Vui lòng kiểm tra kết nối mạng và mở lại tab.</p>';
                        });
                    break;
                case '#members-tab':
                    renderMembersTab();
                    break;
                case '#relations-tab':
                    renderRelationsTab();
                    break;
                case '#member-data-table-tab':
                    renderMemberDataTable();
                    break;
                case '#family-print-tab':
                    renderFamilyPrintTab();
                    break;
                case '#posts-tab':
                    renderPostsTab();
                    break;
                case '#archive-tab':
                    renderArchiveTab();
                    break;
                case '#settings-tab':
                    renderSettingsTab();
                    break;
                case '#book-tab':
                    renderBookTab();
                    break;
                case '#genealogy-tab':
                    renderGenealogyTab();
                    break;
                case '#branches-tab':
                    renderBranchesTab();
                    break;
            }
        });
    });
}


// ─── TRA CỨU QUAN HỆ: đọc quan hệ fid/mid/pid của Family App ───
let relationsSelectedId = '';
let relationsSearchBound = false;
// Chuẩn hóa truy vấn tiếng Việt: bỏ dấu thanh (sắc, huyền, hỏi, ngã, nặng)
// nhưng giữ nguyên dấu cấu tạo chữ (ă, â, ê, ô, ơ, ư). Vì vậy "Hòa" và "Hoà"
// được coi là tương đương mà vẫn phân biệt "a", "ă", "â"...
function normalizeVietnameseSearchText(value) {
    return String(value == null ? '' : value)
        .normalize('NFD')
        .replace(/[\u0300\u0301\u0303\u0309\u0323]/g, '')
        .replace(/[đĐ]/g, 'd')
        .normalize('NFC')
        .toLocaleLowerCase('vi')
        .replace(/\s+/g, ' ')
        .trim();

}

let relationsLastReport = null;
function relationValidId(value){const id=String(value??'').trim();return id&&id!=='0'&&!['null','undefined'].includes(id.toLowerCase())?id:'';}
function relationNormalizeText(value){return normalizeVietnameseSearchText(value);}
function relationYear(value){const text=String(value??'').trim();if(!text||text==='0')return '—';const match=text.match(/\b(?:18|19|20)\d{2}\b/);return match?match[0]:text;}
function relationComparePeople(a,b){const ao=Number(a.order),bo=Number(b.order),ah=Number.isFinite(ao)&&String(a.order??'').trim()!=='',bh=Number.isFinite(bo)&&String(b.order??'').trim()!=='';if(ah&&bh&&ao!==bo)return ao-bo;if(ah!==bh)return ah?-1:1;const ay=relationYear(a.birth_date),by=relationYear(b.birth_date);if(ay!==by&&ay!=='—'&&by!=='—')return Number(ay)-Number(by);return String(a.full_name||'').localeCompare(String(b.full_name||''),'vi');}
function buildFamilyRelationsIndex(members){const byId=new Map(members.map(p=>[String(p.id),p])),childrenOf=new Map(),spousesOf=new Map();for(const person of members){const f=relationValidId(person.fid),m=relationValidId(person.mid);for(const pid of new Set([f,m].filter(Boolean))){if(!childrenOf.has(pid))childrenOf.set(pid,[]);childrenOf.get(pid).push(person);}const spouseId=relationValidId(person.pid);if(spouseId&&byId.has(spouseId)&&spouseId!==String(person.id)){if(!spousesOf.has(String(person.id)))spousesOf.set(String(person.id),new Set());if(!spousesOf.has(spouseId))spousesOf.set(spouseId,new Set());spousesOf.get(String(person.id)).add(spouseId);spousesOf.get(spouseId).add(String(person.id));}}for(const list of childrenOf.values())list.sort(relationComparePeople);return{byId,childrenOf,spousesOf};}
function relationGetParents(index,id){const p=index.byId.get(String(id)),f=relationValidId(p?.fid),m=relationValidId(p?.mid);return{father:f?(index.byId.get(f)||null):null,mother:m?(index.byId.get(m)||null):null};}
function relationGetSpouses(index,id){return [...(index.spousesOf.get(String(id))||new Set())].map(s=>index.byId.get(s)).filter(Boolean).sort(relationComparePeople);}
function relationGetSiblings(index,id){const p=index.byId.get(String(id));if(!p)return[];const ids=[relationValidId(p.fid),relationValidId(p.mid)].filter(Boolean);if(!ids.length)return[];const found=new Map();for(const parentId of ids)for(const child of index.childrenOf.get(parentId)||[])if(String(child.id)!==String(id))found.set(String(child.id),child);return[...found.values()].sort(relationComparePeople);}
function relationAncestorName(depth,p,side){const branch=side==='maternal'?'ngoại':side==='paternal'?'nội':'nội/ngoại';const gender=p?.gender==='Nam'?'ông':p?.gender==='Nữ'?'bà':'';if(depth===1)return side==='maternal'?'Mẹ':side==='paternal'?'Cha':'Cha/mẹ';if(depth===2)return(gender==='bà'?'Bà':gender==='ông'?'Ông':'Ông/bà')+' '+branch;if(depth===3)return'Cố '+(gender||'');if(depth===4)return'Vãi '+(gender||'');if(depth===5)return'Cao '+(gender||'');return'Ngài ('+depth+' đời trên)';}
function relationBuildReport(index,focal){const parents=relationGetParents(index,focal.id),ancestorMap=new Map(),queue=[{person:focal,depth:0,side:'self',path:new Set([String(focal.id)])}],visitedPaths=new Set();while(queue.length){const item=queue.shift();if(item.depth>=15)continue;const currentParents=relationGetParents(index,item.person.id);for(const [side,parent] of [['paternal',currentParents.father],['maternal',currentParents.mother]]){if(!parent)continue;const id=String(parent.id);if(item.path.has(id))continue;const branch=item.depth===0?side:item.side;const pathKey=id+'|'+branch;if(visitedPaths.has(pathKey))continue;visitedPaths.add(pathKey);const depth=item.depth+1;const existing=ancestorMap.get(id);if(!existing)ancestorMap.set(id,{person:parent,depth,side:branch,label:relationAncestorName(depth,parent,branch)});else if(existing.depth===depth&&existing.side!==branch){existing.side='both';existing.label=relationAncestorName(depth,parent,'both');}queue.push({person:parent,depth,side:branch,path:new Set([...item.path,id])});}}const ancestors=[...ancestorMap.values()].sort((a,b)=>a.depth-b.depth||((a.person.gender==='Nam'?0:a.person.gender==='Nữ'?1:2)-(b.person.gender==='Nam'?0:b.person.gender==='Nữ'?1:2))||(a.side==='paternal'?-1:b.side==='paternal'?1:0)||relationComparePeople(a.person,b.person));const siblings=relationGetSiblings(index,focal.id),fatherSiblings=parents.father?relationGetSiblings(index,parents.father.id):[],motherSiblings=parents.mother?relationGetSiblings(index,parents.mother.id):[],spouses=relationGetSpouses(index,focal.id),descendants=[],visited=new Set([String(focal.id)]),queueDesc=[{person:focal,level:0}];while(queueDesc.length){const item=queueDesc.shift();if(item.level>=12)continue;for(const child of index.childrenOf.get(String(item.person.id))||[]){const id=String(child.id);if(visited.has(id))continue;visited.add(id);const p=relationGetParents(index,id);descendants.push({person:child,level:item.level+1,spouses:relationGetSpouses(index,id),father:p.father,mother:p.mother});queueDesc.push({person:child,level:item.level+1});}}const counts=new Map();let later=0;for(const item of descendants){if(item.level<=4)counts.set(item.level,(counts.get(item.level)||0)+1);else later++;}const labels={1:'con',2:'cháu nội',3:'chắt',4:'chít'},summary=[...counts.entries()].sort((a,b)=>a[0]-b[0]).map(([l,n])=>n+' '+labels[l]);if(later)summary.push(later+' đời sau');return{focal,parents,ancestors,spouses,siblings,fatherSiblings,motherSiblings,descendants,summary:summary.join(', ')};}
function relationEscapeHtml(value){return String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
function relationDisplayName(p){const name=String(p?.full_name||p?.id||'').trim();const generation=Number(p?.generation);const normalized=relationNormalizeText(name);if(Number.isFinite(generation)&&generation>0&&generation<=5&&!(normalized.includes('le huu')&&normalized.includes('vo danh'))){const words=name.split(/\s+/).filter(Boolean);return words.length>3?words.slice(-3).join(' '):name;}return name;}
function relationPersonButton(p,label){return p?'<button type="button" class="relations-person-link" data-rel-person-id="'+relationEscapeHtml(p.id)+'">'+relationEscapeHtml(label||relationDisplayName(p))+'</button>':'—';}
function relationColumnClass(label){const value=String(label||'').trim();if(/^(sinh|mất|năm sinh|năm mất)$/i.test(value))return'relations-date-column';if(/^(giới tính|địa chỉ|bên|vợ \/ chồng|bố \/ mẹ|chi \/ phái)$/i.test(value))return'relations-secondary-column';return'';}
function relationTable(headers,rows,empty){if(!rows.length)return'<div class="relations-empty">'+relationEscapeHtml(empty)+'</div>';const personList=headers.join('|')==='Họ tên|Giới tính|Sinh|Mất|Địa chỉ';return'<div class="relations-card-body"><table class="relations-table'+(personList?' relations-table-person-list':'')+'"><thead><tr>'+headers.map(h=>'<th class="'+relationColumnClass(h)+'">'+relationEscapeHtml(h)+'</th>').join('')+'</tr></thead><tbody>'+rows.map(row=>'<tr>'+row.map((v,i)=>'<td class="'+relationColumnClass(headers[i])+'">'+v+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>';}
function ensureRelationsMobileDateStyles(){if(document.getElementById('relations-mobile-date-styles'))return;const style=document.createElement('style');style.id='relations-mobile-date-styles';style.textContent='@media (max-width: 768px){.relations-table .relations-date-column{display:none!important;}}';document.head.appendChild(style);}
function relationCard(title,body,count){return'<section class="relations-card"><h3><span>'+relationEscapeHtml(title)+'</span>'+(count?'<small class="relations-muted">'+count+'</small>':'')+'</h3>'+body+'</section>';}
function relationPersonBasicCells(p){return[relationYear(p.birth_date),hasMemberDeathDate(p)?relationYear(p.death_date):(isMemberDeceased(p)?'đã mất':'—'),p.address||'—'].map(relationEscapeHtml);}
function openRelationsMemberProfile(memberId) {
    const member = allMembers.find(item => String(item.id) === String(memberId));
    if (!member) {
        if (typeof showToast === 'function') showToast('Không tìm thấy hồ sơ thành viên.', 'error');
        return;
    }
    openMemberDetailPage(member.id);
}

let memberDetailPopstateBound = false;
function memberDetailEscape(value) {
    const text = String(value == null ? '' : value).normalize('NFC');
    return typeof escapeManagedUserText === 'function'
        ? escapeManagedUserText(text)
        : text.replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}
function memberDetailYear(value) {
    const text = String(value == null ? '' : value).trim();
    if (!text || text === '0') return '—';
    const match = text.match(/\b(?:18|19|20)\d{2}\b/);
    return match ? match[0] : text;
}
function memberDetailCanEdit(member) {
    const branchCode = typeof getInputBranch === 'function' ? getInputBranch() : '';
    return (typeof isAdmin === 'function' && isAdmin()) ||
        (!!branchCode && String(member.branch || '') === String(branchCode));
}
function memberDetailRelationCard(title, people, emptyText) {
    const rows = people.length ? people.map(person => {
        const avatar = person.image || (person.gender === 'Nữ'
            ? 'https://cdn-icons-png.flaticon.com/512/4128/4128349.png'
            : 'https://cdn-icons-png.flaticon.com/512/4128/4128176.png');
        return '<button type="button" class="member-detail-person" data-profile-person-id="' + memberDetailEscape(person.id) + '">' +
            '<img src="' + memberDetailEscape(avatar) + '" alt="" onerror="this.src=\'https://via.placeholder.com/48\'">' +
            '<span><strong>' + memberDetailEscape(person.full_name || 'Chưa có tên') + '</strong>' +
            '<small>' + memberDetailEscape(person.gender || '') +
            (isMemberDeceased(person) ? ' · đã mất' : '') + '</small></span><i class="bi bi-chevron-right" aria-hidden="true"></i></button>';
    }).join('') : '<p class="member-detail-empty">' + memberDetailEscape(emptyText) + '</p>';
    return '<section class="member-detail-card"><button type="button" class="member-detail-card-heading" aria-expanded="true"><span><i class="bi bi-people" aria-hidden="true"></i>' + memberDetailEscape(title) + '</span><i class="bi bi-chevron-up" aria-hidden="true"></i></button><div class="member-detail-card-content">' + rows + '</div></section>';
}
function renderMemberDetailPage(memberId) {
    const root = document.getElementById('member-detail-page');
    const member = allMembers.find(item => String(item.id) === String(memberId));
    if (!root || !member) {
        if (root) root.innerHTML = '<div class="member-detail-not-found">Không tìm thấy hồ sơ thành viên.</div>';
        return;
    }
    const byId = id => id ? allMembers.find(item => String(item.id) === String(id)) : null;
    const father = byId(member.fid);
    const mother = byId(member.mid);
    const spouseMap = new Map();
    const spouseId = String(member.pid || '');
    if (spouseId && spouseId !== '0') {
        const spouse = byId(spouseId);
        if (spouse) spouseMap.set(String(spouse.id), spouse);
    }
    allMembers.forEach(person => {
        if (String(person.pid || '') === String(member.id) && String(person.id) !== String(member.id)) {
            spouseMap.set(String(person.id), person);
        }
    });
    const spouses = [...spouseMap.values()];
    const children = allMembers.filter(person =>
        String(person.fid || '') === String(member.id) || String(person.mid || '') === String(member.id)
    ).sort((a, b) => {
        const ao = Number(a.order), bo = Number(b.order);
        if (Number.isFinite(ao) && Number.isFinite(bo) && ao !== bo) return ao - bo;
        return String(a.full_name || '').localeCompare(String(b.full_name || ''), 'vi');
    });
    const avatar = member.image || (member.gender === 'Nữ'
        ? 'https://cdn-icons-png.flaticon.com/512/4128/4128349.png'
        : 'https://cdn-icons-png.flaticon.com/512/4128/4128176.png');
    const deceased = isMemberDeceased(member);
    const canEdit = memberDetailCanEdit(member);
    const missing = [];
    if (!member.birth_date) missing.push('năm sinh');
    if (!member.image) missing.push('ảnh');
    const value = (v, fallback = '—') => memberDetailEscape(v == null || String(v).trim() === '' ? fallback : v);
    const detailRows = [
        ['Giới tính', member.gender || '—'],
        ['Ngày sinh', member.birth_date || '—'],
        ['Ngày mất', member.death_date || '—'],
        ['Nghề nghiệp', member.job || '—'],
        ['Điện thoại', member.phone || '—'],
        ['Địa chỉ', member.address || '—'],
        ['Chi / phái', member.branch || '—'],
        ['Đời', member.generation || '—']
    ];
    const basic = '<div class="member-detail-fields">' + detailRows.map(([label, val]) =>
        '<div class="member-detail-field"><span>' + memberDetailEscape(label) + '</span><strong>' + value(val) + '</strong></div>'
    ).join('') + (member.biography ? '<div class="member-detail-field member-detail-wide"><span>Tiểu sử</span><strong class="member-detail-preserve">' + value(member.biography) + '</strong></div>' : '') +
    (member.note ? '<div class="member-detail-field member-detail-wide"><span>Ghi chú</span><strong class="member-detail-preserve">' + value(member.note) + '</strong></div>' : '') + '</div>';
    const parents = [father, mother].filter(Boolean);
    root.innerHTML = '<div class="member-detail-shell">' +
        '<nav class="member-detail-breadcrumb"><button type="button" data-profile-back>Họ Lê Công</button><span>›</span><button type="button" data-profile-back>Thành viên</button><span>›</span><strong>' + memberDetailEscape(member.full_name) + '</strong></nav>' +
        '<header class="member-detail-header"><div class="member-detail-identity"><img src="' + memberDetailEscape(avatar) + '" alt="" onerror="this.src=\'https://via.placeholder.com/64\'"><div><h1>' + memberDetailEscape(member.full_name) + '</h1><p>' + memberDetailEscape(member.gender || '') + (member.generation ? ' · Đời thứ ' + memberDetailEscape(member.generation) : '') + (deceased ? ' · đã mất' : '') + '</p></div></div>' +
        '<div class="member-detail-actions">' + (canEdit ? '<button type="button" class="member-detail-edit member-data-table-action-edit" data-profile-edit="' + memberDetailEscape(member.id) + '"><i class="bi bi-pencil" aria-hidden="true"></i> Sửa</button>' : '') + '</div></header>' +
        (missing.length && canEdit ? '<div class="member-detail-missing">Hồ sơ này còn thiếu: <strong>' + memberDetailEscape(missing.join(' · ')) + '</strong> <button type="button" class="member-data-table-action-edit" data-profile-edit="' + memberDetailEscape(member.id) + '">→ Sửa</button></div>' : '') +
        '<section class="member-detail-card"><button type="button" class="member-detail-card-heading" aria-expanded="true"><span><i class="bi bi-person" aria-hidden="true"></i>Thông tin cơ bản</span><i class="bi bi-chevron-up" aria-hidden="true"></i></button><div class="member-detail-card-content">' + basic + '</div></section>' +
        '<section class="member-detail-card"><button type="button" class="member-detail-card-heading" aria-expanded="true"><span><i class="bi bi-people" aria-hidden="true"></i>Quan hệ</span><i class="bi bi-chevron-up" aria-hidden="true"></i></button><div class="member-detail-card-content">' +
        '<h3 class="member-detail-group-title">Cha mẹ</h3>' + memberDetailRelationCard('Cha mẹ', parents, 'Chưa ghi nhận cha mẹ.') +
        '<h3 class="member-detail-group-title">Vợ / chồng</h3>' + memberDetailRelationCard('Vợ / chồng', spouses, 'Chưa ghi nhận vợ / chồng.') +
        '<h3 class="member-detail-group-title">Con cái</h3>' + memberDetailRelationCard('Con cái', children, 'Chưa ghi nhận con cái.') +
        '</div></section>' +
        '<section class="member-detail-card member-timeline-card"><button type="button" class="member-detail-card-heading" aria-expanded="true"><span><i class="bi bi-hourglass-split" aria-hidden="true"></i>Dòng thời gian cuộc đời</span><i class="bi bi-chevron-up" aria-hidden="true"></i></button><div class="member-detail-card-content">' +
        '<div id="member-life-timeline" class="member-life-timeline"><p class="member-detail-empty">Đang tải các mốc cuộc đời...</p></div>' +
        (canEdit ? '<form id="member-timeline-form" class="member-timeline-form" data-member-id="' + memberDetailEscape(member.id) + '">' +
            '<strong id="member-timeline-form-title">Thêm mốc cuộc đời</strong>' +
            '<div class="member-timeline-form-grid"><label>Năm <input name="year" type="number" min="-3000" max="9999" required placeholder="Ví dụ: 1980"></label>' +
            '<label>Sự kiện <input name="title" type="text" maxlength="200" required placeholder="Ví dụ: Tốt nghiệp đại học"></label></div>' +
            '<label>Nội dung <textarea name="body" maxlength="2000" rows="2" placeholder="Thông tin bổ sung (không bắt buộc)"></textarea></label>' +
            '<input type="hidden" name="event_id" value=""><div class="member-timeline-form-actions"><button type="submit" class="member-detail-edit">Lưu mốc</button><button type="button" data-timeline-cancel hidden>Hủy sửa</button></div>' +
            '</form>' : '') +
        '</div></section></div>';
    root.dataset.memberId = String(member.id);
}
async function loadMemberLifeTimeline(memberId) {
    const container = document.getElementById('member-life-timeline');
    if (!container) return;
    container.innerHTML = '<p class="member-detail-empty">Đang tải các mốc cuộc đời...</p>';
    try {
        const response = await fetch(`${API_URL}/api/members/${encodeURIComponent(memberId)}/timeline`, {
            headers: getManagedUserAuthHeaders()
        });
        const data = await response.json();
        if (!response.ok || !data.success) throw new Error(data.message || 'Không thể tải dòng thời gian.');
        if (!data.events?.length) {
            container.innerHTML = '<p class="member-detail-empty">Chưa có mốc cuộc đời. Có thể bổ sung các sự kiện quan trọng bên dưới.</p>';
            return;
        }
        container.innerHTML = '<ol class="member-life-timeline-list">' + data.events.map(event => {
            const year = memberDetailEscape(event.year);
            const title = memberDetailEscape(event.title);
            const body = memberDetailEscape(event.body || '');
            const controls = !event.derived && document.getElementById('member-timeline-form')
                ? '<span class="member-timeline-controls"><button type="button" data-timeline-edit="' + memberDetailEscape(event.id) + '" aria-label="Sửa mốc">Sửa</button><button type="button" data-timeline-delete="' + memberDetailEscape(event.id) + '" aria-label="Xóa mốc">Xóa</button></span>'
                : event.derived ? '<small class="member-timeline-source">Tự tổng hợp từ hồ sơ</small>' : '';
            return '<li><span class="member-timeline-year">' + year + '</span><div class="member-timeline-event"><strong>' + title + '</strong>' +
                (body ? '<p>' + body + '</p>' : '') + controls + '</div></li>';
        }).join('') + '</ol>';
    } catch (error) {
        console.error('Lỗi tải dòng thời gian cuộc đời:', error);
        container.innerHTML = '<p class="member-detail-empty">' + memberDetailEscape(error.message || 'Không thể tải dòng thời gian.') + '</p>';
    }
}

function resetMemberTimelineForm() {
    const form = document.getElementById('member-timeline-form');
    if (!form) return;
    form.reset();
    form.elements.event_id.value = '';
    document.getElementById('member-timeline-form-title').textContent = 'Thêm mốc cuộc đời';
    const cancel = form.querySelector('[data-timeline-cancel]');
    if (cancel) cancel.hidden = true;
}

async function saveMemberTimelineEvent(form) {
    const memberId = form.dataset.memberId;
    const eventId = form.elements.event_id.value;
    const payload = {
        year: Number(form.elements.year.value),
        title: form.elements.title.value.trim(),
        body: form.elements.body.value.trim()
    };
    const url = `${API_URL}/api/members/${encodeURIComponent(memberId)}/timeline` +
        (eventId ? '/' + encodeURIComponent(eventId) : '');
    const response = await fetch(url, {
        method: eventId ? 'PUT' : 'POST',
        headers: { ...getManagedUserAuthHeaders(), 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
    });
    const data = await response.json();
    if (!response.ok || !data.success) throw new Error(data.message || 'Không thể lưu mốc cuộc đời.');
    resetMemberTimelineForm();
    await loadMemberLifeTimeline(memberId);
}

function openMemberDetailPage(memberId) {
    let root = document.getElementById('member-detail-page');
    if (!root) {
        root = document.createElement('main');
        root.id = 'member-detail-page';
        root.className = 'member-detail-page';
        document.body.appendChild(root);
        root.addEventListener('click', event => {

            const timelineForm = event.target.closest('#member-timeline-form');
            if (timelineForm && event.target.matches('[data-timeline-cancel]')) {
                resetMemberTimelineForm();
                return;
            }
            const timelineEdit = event.target.closest('[data-timeline-edit]');
            if (timelineEdit) {
                const eventId = timelineEdit.dataset.timelineEdit;
                fetch(`${API_URL}/api/members/${encodeURIComponent(root.dataset.memberId)}/timeline`, { headers: getManagedUserAuthHeaders() })
                    .then(response => response.json())
                    .then(data => {
                        const eventItem = (data.events || []).find(item => String(item.id) === String(eventId));
                        const form = document.getElementById('member-timeline-form');
                        if (!eventItem || !form) return;
                        form.elements.year.value = eventItem.year;
                        form.elements.title.value = eventItem.title;
                        form.elements.body.value = eventItem.body || '';
                        form.elements.event_id.value = eventId;
                        document.getElementById('member-timeline-form-title').textContent = 'Sửa mốc cuộc đời';
                        form.querySelector('[data-timeline-cancel]').hidden = false;
                        form.scrollIntoView({ behavior: 'smooth', block: 'center' });
                    }).catch(error => alert(error.message || 'Không thể tải mốc cần sửa.'));
                return;
            }
            const timelineDelete = event.target.closest('[data-timeline-delete]');
            if (timelineDelete) {
                const eventId = timelineDelete.dataset.timelineDelete;
                if (!confirm('Bạn có chắc muốn xóa mốc thời gian này?')) return;
                fetch(`${API_URL}/api/members/${encodeURIComponent(root.dataset.memberId)}/timeline/${encodeURIComponent(eventId)}`, {
                    method: 'DELETE', headers: getManagedUserAuthHeaders()
                }).then(response => response.json().then(data => ({ response, data })))
                    .then(({ response, data }) => {
                        if (!response.ok || !data.success) throw new Error(data.message || 'Không thể xóa mốc.');
                        loadMemberLifeTimeline(root.dataset.memberId);
                    }).catch(error => alert(error.message || 'Không thể xóa mốc.'));
                return;
            }
            const back = event.target.closest('[data-profile-back]');
            if (back) { event.preventDefault(); closeMemberDetailPage(); return; }
            const heading = event.target.closest('.member-detail-card-heading');
            if (heading) {
                const content = heading.nextElementSibling;
                const expanded = heading.getAttribute('aria-expanded') === 'true';
                heading.setAttribute('aria-expanded', String(!expanded));
                content.hidden = expanded;
                heading.querySelector('.bi-chevron-up, .bi-chevron-down')?.classList.toggle('bi-chevron-up', !expanded);
                heading.querySelector('.bi-chevron-up, .bi-chevron-down')?.classList.toggle('bi-chevron-down', expanded);
                return;
            }
            const personLink = event.target.closest('[data-profile-person-id]');
            if (personLink) { openMemberDetailPage(personLink.dataset.profilePersonId); return; }
            const edit = event.target.closest('[data-profile-edit]');
            if (edit) {
                const id = edit.dataset.profileEdit;
                const person = allMembers.find(item => String(item.id) === String(id));
                if (!person || !memberDetailCanEdit(person)) return;
                const trustedEvent = event;
                closeMemberDetailPage(false);
                history.replaceState({}, '', '/');
                if (typeof window.openEditModal === 'function') window.openEditModal(id, trustedEvent);
            }
        });
        root.addEventListener('submit', event => {
            const form = event.target.closest('#member-timeline-form');
            if (!form) return;
            event.preventDefault();
            const submit = form.querySelector('button[type="submit"]');
            if (submit) { submit.disabled = true; submit.textContent = 'Đang lưu...'; }
            saveMemberTimelineEvent(form).catch(error => alert(error.message || 'Không thể lưu mốc.'))
                .finally(() => { if (submit) { submit.disabled = false; submit.textContent = 'Lưu mốc'; } });
        });
    }
    root.hidden = false;
    document.body.classList.add('member-detail-open');
    renderMemberDetailPage(memberId);
    loadMemberLifeTimeline(memberId);
    history.pushState({ familyMemberDetail: true, memberId: String(memberId) }, '', '/people/' + encodeURIComponent(memberId));
    if (!memberDetailPopstateBound) {
        memberDetailPopstateBound = true;
        window.addEventListener('popstate', event => {
            const page = document.getElementById('member-detail-page');
            if (!page) return;
            if (event.state && event.state.familyMemberDetail && event.state.memberId) {
                page.hidden = false;
                document.body.classList.add('member-detail-open');
                renderMemberDetailPage(event.state.memberId);
            } else {
                page.hidden = true;
                document.body.classList.remove('member-detail-open');
            }
        });
    }
    window.scrollTo({ top: 0, behavior: 'instant' });
}
function closeMemberDetailPage(goBack = true) {
    const root = document.getElementById('member-detail-page');
    if (!root) return;
    root.hidden = true;
    document.body.classList.remove('member-detail-open');
    if (goBack && history.state && history.state.familyMemberDetail) history.back();
}
function renderRelationsTab(){const root=document.getElementById('relations-report'),search=document.getElementById('relations-person-search'),results=document.getElementById('relations-person-results'),exportButton=document.getElementById('relations-export-pdf');if(!root||!search||!results)return;if(!relationsSearchBound){relationsSearchBound=true;search.addEventListener('input',renderRelationsSearchResults);results.addEventListener('click',e=>{const b=e.target.closest('[data-rel-pick-id]');if(!b)return;e.preventDefault();relationsSelectPerson(b.dataset.relPickId);search.value='';results.innerHTML='';results.style.display='none';search.setAttribute('aria-expanded','false');});root.addEventListener('click',e=>{const exportButton=e.target.closest('#relations-export-pdf');if(exportButton){e.preventDefault();exportRelationsProfilePdf();return;}const openButton=e.target.closest('[data-rel-open-profile]');if(openButton){e.preventDefault();e.stopPropagation();const memberId=openButton.dataset.relOpenProfile;openRelationsMemberProfile(memberId);return;}const b=e.target.closest('[data-rel-person-id]');if(!b)return;relationsSelectPerson(b.dataset.relPersonId);search.value='';results.style.display='none';});document.addEventListener('click',e=>{if(!e.target.closest('.relations-picker'))results.style.display='none';});}if(!relationsSelectedId||!allMembers.some(p=>String(p.id)===relationsSelectedId)){const rootPerson=allMembers.find(p=>p.is_root===true||p.is_root==='1'||p.is_root===1),first=allMembers.slice().sort((a,b)=>(Number(a.generation)||999)-(Number(b.generation)||999)||relationComparePeople(a,b))[0];relationsSelectedId=String((rootPerson||first||{}).id||'');}renderRelationsReport();}
function relationSearchComparePeople(a,b){
    const ag=Number(a.generation),bg=Number(b.generation),av=Number.isFinite(ag)&&ag>0,bv=Number.isFinite(bg)&&bg>0;
    if(av!==bv)return av?-1:1;
    if(av&&bv&&ag!==bg)return ag-bg;
    const branch=relationNormalizeText(a.branch).localeCompare(relationNormalizeText(b.branch),'vi');
    if(branch)return branch;
    const name=String(a.full_name||'').localeCompare(String(b.full_name||''),'vi');
    if(name)return name;
    const ao=Number(a.order),bo=Number(b.order),aok=Number.isFinite(ao)&&String(a.order??'').trim()!=='',bok=Number.isFinite(bo)&&String(b.order??'').trim()!=='';
    if(aok!==bok)return aok?-1:1;
    return aok&&bok?ao-bo:0;
}
function renderRelationsSearchResults(){const search=document.getElementById('relations-person-search'),results=document.getElementById('relations-person-results');if(!search||!results)return;const normalizeExactName=value=>normalizeVietnameseSearchText(value);const q=normalizeExactName(search.value);if(!q){results.style.display='none';results.innerHTML='';return;}const hits=allMembers.filter(p=>{const fullName=normalizeExactName(p.full_name);return q.includes(' ')?fullName===q:fullName.split(' ').some(part=>part===q);}).sort(relationSearchComparePeople).slice(0,40);results.innerHTML=hits.length?hits.map(p=>'<button type="button" class="relations-search-result" role="option" data-rel-pick-id="'+relationEscapeHtml(p.id)+'"><strong>'+relationEscapeHtml(p.full_name)+'</strong><small>ID: '+relationEscapeHtml(p.id)+(p.generation?' · Đời '+relationEscapeHtml(p.generation):'')+(p.birth_date?' · Sinh '+relationEscapeHtml(relationYear(p.birth_date)):'')+'</small></button>').join(''):'<div class="relations-empty">Không tìm thấy người có tên khớp chính xác.</div>';results.style.display='block';}
function relationsSelectPerson(id){if(!allMembers.some(p=>String(p.id)===String(id)))return;relationsSelectedId=String(id);renderRelationsReport();const p=allMembers.find(x=>String(x.id)===relationsSelectedId),selected=document.getElementById('relations-selected-person');if(selected)selected.innerHTML='Đang tra cứu: <strong class="relations-selected-name">'+relationEscapeHtml(p?relationDisplayName(p):id)+'</strong>';document.getElementById('relations-report')?.scrollIntoView({behavior:'smooth',block:'start'});}
function renderRelationsReport(){const root=document.getElementById('relations-report');if(!root)return;ensureRelationsMobileDateStyles();const index=buildFamilyRelationsIndex(Array.isArray(allMembers)?allMembers:[]),focal=index.byId.get(String(relationsSelectedId));if(!focal){root.innerHTML='<div class="relations-empty">Chưa có dữ liệu thành viên để tra cứu.</div>';relationsLastReport=null;return;}const r=relationBuildReport(index,focal);relationsLastReport=r;const spouseLabel=focal.gender==='Nam'?'Vợ':focal.gender==='Nữ'?'Chồng':'Vợ / chồng';const overview='<div class="relations-card-body"><table class="relations-table relations-person-overview"><thead><tr>'+['Đời thứ','Giới tính','Sinh','Mất','Địa chỉ','Chi / phái'].map(h=>'<th class="'+relationColumnClass(h)+'">'+h+'</th>').join('')+'</tr></thead><tbody><tr><td>'+relationEscapeHtml(focal.generation||'—')+'</td><td>'+relationEscapeHtml(focal.gender||'—')+'</td><td class="relations-date-column">'+relationEscapeHtml(relationYear(focal.birth_date))+'</td><td class="relations-date-column">'+relationEscapeHtml(isMemberDeceased(focal)?relationYear(focal.death_date):'—')+'</td><td>'+relationEscapeHtml(focal.address||'—')+'</td><td>'+relationEscapeHtml(focal.branch||'—')+'</td></tr></tbody></table></div><div class="relations-card-actions"><button type="button" class="btn-control relations-export-pdf relations-action-button" id="relations-export-pdf"><i class="bi bi-file-earmark-pdf" aria-hidden="true"></i> Xuất PDF</button><button type="button" class="relations-open-profile-link" data-rel-open-profile="'+relationEscapeHtml(focal.id)+'"><span>Mở Hồ sơ</span><i class="bi bi-arrow-right" aria-hidden="true"></i></button></div>';let html=relationCard(relationDisplayName(focal)||'Thông tin thành viên',overview);const ar=r.ancestors.map(x=>[relationPersonButton(x.person),relationEscapeHtml(x.label),...relationPersonBasicCells(x.person)]);html+=relationCard('Tổ tiên',relationTable(['Họ tên','Quan hệ','Sinh','Mất','Địa chỉ'],ar,'Chưa ghi nhận cha mẹ.'));html+=relationCard(spouseLabel+' ('+r.spouses.length+')',relationTable(['Họ tên','Giới tính','Sinh','Mất','Địa chỉ'],r.spouses.map(p=>[relationPersonButton(p),relationEscapeHtml(p.gender||'—'),...relationPersonBasicCells(p)]),'Chưa ghi nhận vợ/chồng.'));if(r.siblings.length){
    const siblingTitle=person=>{
        const gender=String(person?.gender||'').trim();
        if(gender!=='Nam'&&gender!=='Nữ')return 'Anh / Chị / Em';
        let older=null;
        const personOrder=Number(person?.order),focalOrder=Number(focal?.order);
        const hasPersonOrder=String(person?.order??'').trim()!==''&&Number.isFinite(personOrder);
        const hasFocalOrder=String(focal?.order??'').trim()!==''&&Number.isFinite(focalOrder);
        if(hasPersonOrder&&hasFocalOrder&&personOrder!==focalOrder)older=personOrder<focalOrder;
        else {
            const personYear=relationYear(person?.birth_date),focalYear=relationYear(focal?.birth_date);
            if(personYear!=='—'&&focalYear!=='—'&&Number(personYear)!==Number(focalYear))older=Number(personYear)<Number(focalYear);
        }
        if(older===true)return gender==='Nam'?'Anh':'Chị';
        if(older===false)return gender==='Nam'?'Em trai':'Em gái';
        return gender==='Nam'?'Anh / Em trai':'Chị / Em gái';
    };
    html+=relationCard('Anh chị em ('+r.siblings.length+')',
        relationTable(['Họ tên','Danh xưng','Giới tính','Sinh','Mất','Địa chỉ'],
            r.siblings.map(p=>[relationPersonButton(p),relationEscapeHtml(siblingTitle(p)),relationEscapeHtml(p.gender||'—'),...relationPersonBasicCells(p)]),
            'Không có anh chị em được ghi nhận.'
        )
    );
}function relationUncleTitle(person,parent,side){
    const gender=String(person?.gender||'').trim();
    if(gender!=='Nam'&&gender!=='Nữ')return 'Chưa xác định';
    let older=null;
    const personOrder=Number(person?.order),parentOrder=Number(parent?.order);
    const hasPersonOrder=String(person?.order??'').trim()!==''&&Number.isFinite(personOrder);
    const hasParentOrder=String(parent?.order??'').trim()!==''&&Number.isFinite(parentOrder);
    if(hasPersonOrder&&hasParentOrder&&personOrder!==parentOrder)older=personOrder<parentOrder;
    else {
        const personYear=relationYear(person?.birth_date),parentYear=relationYear(parent?.birth_date);
        if(personYear!=='—'&&parentYear!=='—'&&Number(personYear)!==Number(parentYear))older=Number(personYear)<Number(parentYear);
    }
    if(older===null)return 'Chưa xác định';
    if(side==='paternal')return gender==='Nữ'?'Cô':older?'Bác':'Chú';
    if(older)return gender==='Nam'?'Bác trai':'Bác gái';
    return gender==='Nam'?'Cậu':'Dì';
}

const uncleEntries=r.fatherSiblings.map(person=>({person,title:relationUncleTitle(person,r.parents.father,'paternal')}));
html+=relationCard('Bác, chú, cô ('+uncleEntries.length+')',
    relationTable(['Họ tên','Danh xưng','Giới tính','Sinh','Mất','Địa chỉ'],
        uncleEntries.map(({person,title})=>[relationPersonButton(person),relationEscapeHtml(title),relationEscapeHtml(person.gender||'—'),...relationPersonBasicCells(person)]),
        'Chưa ghi nhận anh chị em của cha.'
    )
);const descendantHeaders=['Họ tên','Đời thứ','Năm sinh','Vợ / chồng','Địa chỉ','Bố / Mẹ'];const descendantRows=items=>items.map(x=>[relationPersonButton(x.person),relationEscapeHtml(x.person.generation||'—'),relationEscapeHtml(relationYear(x.person.birth_date)),x.spouses.length?x.spouses.map(p=>relationPersonButton(p)).join('<br>'):'—',relationEscapeHtml(x.person.address||x.spouses.find(p=>p.address)?.address||'—'),relationEscapeHtml([x.father?relationDisplayName(x.father):'',x.mother?relationDisplayName(x.mother):''].filter(Boolean).join(' · ')||'—')]);const descendantGroups=[{level:1,title:'Con'},{level:2,title:'Cháu'},{level:3,title:'Chắt'},{level:4,title:'Chít'}];for(const group of descendantGroups){const items=r.descendants.filter(x=>x.level===group.level);if(!items.length)continue;html+=relationCard(group.title,relationTable(descendantHeaders,descendantRows(items),'Chưa ghi nhận.'),items.length+' người');}const laterDescendants=r.descendants.filter(x=>x.level>4);if(laterDescendants.length){html+=relationCard('Các đời tiếp theo',relationTable(descendantHeaders,descendantRows(laterDescendants),'Chưa ghi nhận.'),laterDescendants.length+' người');}root.innerHTML=html;const selected=document.getElementById('relations-selected-person');if(selected)selected.textContent='Đang tra cứu: '+(relationDisplayName(focal)||focal.id)+' · ID '+focal.id;}

async function exportRelationsProfilePdf(){
    const member=allMembers.find(p=>String(p.id)===String(relationsSelectedId));
    if(!member){alert('Vui lòng chọn người cần xuất PDF.');return;}
    const button=document.getElementById('relations-export-pdf');
    if(button?.disabled)return;
    const originalHtml=button?.innerHTML;
    if(button){button.disabled=true;button.innerHTML='<i class="bi bi-hourglass-split" aria-hidden="true"></i> Đang xuất…';}
    try{
        if(typeof window.createRelationsProfilePdfBlob!=='function')throw new Error('Bộ dựng PDF chưa tải xong. Hãy tải lại trang rồi thử lại.');
        const report=relationsLastReport||relationBuildReport(buildFamilyRelationsIndex(allMembers),member);
        const result=await window.createRelationsProfilePdfBlob({member,report,allMembers,clanName:'Gia Phả Họ Lê Công'});
        if(!result?.blob||!(result.blob instanceof Blob))throw new Error('Không tạo được dữ liệu PDF hợp lệ.');
        const url=URL.createObjectURL(result.blob),link=document.createElement('a');
        link.href=url;link.download=result.filename||'quan-he-gia-pha.pdf';
        document.body.appendChild(link);link.click();link.remove();
        window.setTimeout(()=>URL.revokeObjectURL(url),30000);
    }catch(error){console.error('Lỗi xuất PDF tra cứu quan hệ:',error);alert('Không thể xuất PDF: '+(error?.message||error));}
    finally{if(button){button.disabled=false;button.innerHTML=originalHtml||'<i class="bi bi-file-earmark-pdf" aria-hidden="true"></i> Xuất PDF';}}
}

// Hàm render dữ liệu chung (khi dữ liệu thay đổi)
function renderData(members) {
    // Sau khi có dữ liệu, cập nhật lại tab đang active
    const activeTab = document.querySelector('.tab-content.active');
    if (!activeTab) {
        renderDashboardTab(); // Mặc định render Dashboard
        return;
    }
    
    switch(activeTab.id) {
        case 'dashboard-tab': renderDashboardTab(); break;
        case 'tree-tab': renderTreeTab(); break;
        case 'members-tab': renderMembersTab(); break;
        case 'relations-tab': renderRelationsTab(); break;
        case 'member-data-table-tab': renderMemberDataTable(); break;
        case 'family-print-tab': renderFamilyPrintTab(); break;
        case 'posts-tab': renderPostsTab(); break;
        case 'archive-tab': renderArchiveTab(); break;
        case 'settings-tab': renderSettingsTab(); break;
        case 'book-tab': renderBookTab(); break;
        case 'genealogy-tab': renderGenealogyTab(); break;
        case 'branches-tab': renderBranchesTab(); break;
    }
}

function renderMemberDataTable() {
    const tableBody = document.getElementById('member-data-table-body');
    if (!tableBody) return;

    const adminCanManageMembers = isAdmin();
    const inputBranch = getInputBranch();
    const canManageAnyMembers = adminCanManageMembers || Boolean(inputBranch);
    const canManageMember = member => adminCanManageMembers
        || Boolean(inputBranch && String(member.branch || '') === String(inputBranch));
    const addButton = document.getElementById('member-data-table-add');
    const actionsHeading = document.getElementById('member-data-table-actions-heading');
    if (addButton) addButton.hidden = !canManageAnyMembers;
    if (actionsHeading) actionsHeading.hidden = !canManageAnyMembers;

    const searchInput = document.getElementById('member-data-table-search');
    if (searchInput && searchInput.dataset.tableSearchBound !== 'true') {
        searchInput.dataset.tableSearchBound = 'true';
        searchInput.addEventListener('input', renderMemberDataTable);
    }

    const columns = [
        { key: 'id', label: 'Mã ID' },
        { key: 'full_name', label: 'Họ tên' },
        { key: 'gender', label: 'Giới tính' },
        { key: 'fid', label: 'Mã cha' },
        { key: 'mid', label: 'Mã mẹ' },
        { key: 'pid', label: 'Mã vợ/chồng' },
        { key: 'birth_date', label: 'Ngày sinh' },
        { key: 'death_date', label: 'Ngày mất' },
        { key: 'is_live', label: 'Tình trạng' },
        { key: 'generation', label: 'Đời' },
        { key: 'order', label: 'Thứ tự' },
        { key: 'branch', label: 'Chi/phái' },
        { key: 'phone', label: 'Điện thoại' },
        { key: 'address', label: 'Địa chỉ' },
        { key: 'job', label: 'Nghề nghiệp' },
        { key: 'biography', label: 'Tiểu sử' },
        { key: 'note', label: 'Ghi chú' },
        { key: 'sheet_source', label: 'Nguồn sheet' },
        { key: 'image', label: 'Ảnh đại diện' }
    ];
    const members = Array.isArray(allMembers) ? allMembers : [];
    const query = normalizeVietnameseSearchText(searchInput?.value || '');
    const filteredMembers = query
        ? members.filter(member => columns.some(({ key }) => {
            const value = key === 'is_live'
                ? (isMemberDeceased(member) ? 'Đã mất' : 'Còn sống')
                : member[key];
            return normalizeVietnameseSearchText(value).includes(query);
        }))
        : members;

    const count = document.getElementById('member-data-table-count');
    if (count) {
        count.textContent = query
            ? `Hiển thị ${filteredMembers.length.toLocaleString('vi-VN')} / ${members.length.toLocaleString('vi-VN')} thành viên`
            : `Tổng cộng ${members.length.toLocaleString('vi-VN')} thành viên`;
    }

    const fragment = document.createDocumentFragment();
    if (!filteredMembers.length) {
        const row = document.createElement('tr');
        const cell = document.createElement('td');
        cell.colSpan = columns.length + Number(canManageAnyMembers);
        cell.className = 'text-center text-secondary py-4';
        cell.textContent = members.length
            ? 'Không tìm thấy thành viên phù hợp.'
            : 'Chưa có dữ liệu thành viên.';
        row.appendChild(cell);
        fragment.appendChild(row);
    } else {
        for (const member of filteredMembers) {
            const row = document.createElement('tr');
            if (canManageMember(member)) {
                row.classList.add('member-data-table-editable-row');
                row.title = 'Nhấp đúp để chỉnh sửa thông tin thành viên';
                row.addEventListener('dblclick', event => {
                    if (event.target instanceof Element && event.target.closest('a, button, input, select, textarea')) {
                        return;
                    }
                    window.openEditModal(member.id, event);
                });
            }

            for (const { key } of columns) {
                const cell = document.createElement('td');
                const rawValue = member[key];
                const normalizedValue = String(rawValue ?? '').trim();
                const value = key === 'is_live'
                    ? (isMemberDeceased(member) ? 'Đã mất' : 'Còn sống')
                    : normalizedValue || '–';

                if (key !== 'is_live' && !normalizedValue) {
                    cell.classList.add('member-data-table-empty-value');
                }

                if (key === 'image' && value !== '–') {
                    try {
                        const imageUrl = new URL(value, window.location.origin);
                        if (imageUrl.protocol === 'http:' || imageUrl.protocol === 'https:') {
                            const link = document.createElement('a');
                            link.className = 'member-data-table-image-link';
                            link.href = imageUrl.href;
                            link.target = '_blank';
                            link.rel = 'noopener noreferrer';
                            link.textContent = 'Mở ảnh';
                            link.title = value;
                            link.setAttribute('aria-label', `Mở ảnh đại diện của ${member.full_name || member.id}`);
                            cell.appendChild(link);
                        } else {
                            cell.textContent = value;
                        }
                    } catch (error) {
                        cell.textContent = value;
                    }
                } else {
                    cell.textContent = value;
                    if (value !== '–') cell.title = value;
                }

                row.appendChild(cell);
            }
            if (canManageAnyMembers) {
                const actionCell = document.createElement('td');
                if (canManageMember(member)) {
                    const actions = document.createElement('div');
                    actions.className = 'member-data-table-actions';

                    const editButton = document.createElement('button');
                    editButton.type = 'button';
                    editButton.className = 'member-data-table-action member-data-table-action-edit';
                    editButton.textContent = 'Sửa';
                    editButton.setAttribute('aria-label', `Sửa thông tin ${member.full_name || member.id}`);
                    editButton.addEventListener('click', event => {
                        event.stopPropagation();
                        window.openEditModal(member.id, event);
                    });
                    actions.appendChild(editButton);

                    const deleteButton = document.createElement('button');
                    deleteButton.type = 'button';
                    deleteButton.className = 'member-data-table-action member-data-table-action-delete';
                    deleteButton.textContent = 'Xóa';
                    deleteButton.setAttribute('aria-label', `Xóa thành viên ${member.full_name || member.id}`);
                    deleteButton.addEventListener('click', event => {
                        event.stopPropagation();
                        deleteMember(member.id);
                    });
                    actions.appendChild(deleteButton);
                    actionCell.appendChild(actions);
                } else {
                    actionCell.classList.add('member-data-table-empty-value');
                    actionCell.textContent = '–';
                }
                row.appendChild(actionCell);
            }
            fragment.appendChild(row);
        }
    }

    tableBody.replaceChildren(fragment);
}

async function refreshBookTab() {
    const container = document.getElementById('book-tab');
    if (!container) return;

    const previousPage = bookInstance && typeof bookInstance.getCurrentPageIndex === 'function'
        ? bookInstance.getCurrentPageIndex()
        : 0;
    if (bookInstance && typeof bookInstance.destroy === 'function') {
        bookInstance.destroy();
    }
    bookInstance = null;
    container.innerHTML = '';
    await renderBookTab();

    if (previousPage > 0 && bookInstance && typeof bookInstance.getPageCount === 'function') {
        bookInstance.flip(Math.min(previousPage, bookInstance.getPageCount() - 1));
    }
}

function renderTreeTab() {
    const treeContainer = document.querySelector('#tree-tab #tree-canvas');
    if (!treeContainer) return;
    const backdropSelect = document.getElementById('tree-backdrop-select');
    const backdropOptions = ['phoenix', 'dragon', 'none'];
    const savedBackdrop = localStorage.getItem('family-app:tree-backdrop');
    const initialBackdrop = backdropOptions.includes(savedBackdrop) ? savedBackdrop : 'phoenix';
    if (backdropSelect) {
        backdropSelect.value = initialBackdrop;
        treeContainer.dataset.treeBackdrop = initialBackdrop;
        backdropSelect.onchange = () => {
            const selectedBackdrop = backdropOptions.includes(backdropSelect.value)
                ? backdropSelect.value
                : 'phoenix';
            treeContainer.dataset.treeBackdrop = selectedBackdrop;
            localStorage.setItem('family-app:tree-backdrop', selectedBackdrop);
        };
    }
    
    // --- BỔ SUNG: Hiển thị thông báo nếu chưa có dữ liệu ---
    if (allMembers.length === 0) {
        treeContainer.innerHTML = '<div style="display:flex; flex-direction:column; justify-content:center; align-items:center; height:100%; color:#666;"><i class="fas fa-tree" style="font-size:48px; margin-bottom:15px; color:#d1d5db;"></i><p>Chưa có dữ liệu để vẽ cây.</p></div>';
        return;
    }
    if (typeof d3 === 'undefined') return;

    // 1. Tạo bộ lọc đời; bộ lọc sẽ được đặt cạnh bộ lọc phái trong thanh công cụ của cây.
    const searchInput = document.getElementById('tree-search-input');
    if (searchInput) searchInput.classList.add('search-input'); // Đảm bảo có class CSS chuẩn
    const generationSelect = document.getElementById('tree-gen-limit') || document.createElement('select');
    generationSelect.id = 'tree-gen-limit';
    generationSelect.className = 'tree-select tree-layout-control';
    const previousGeneration = generationSelect.value;
    const maxGen = Math.max(...allMembers.map(member => parseInt(member.generation) || 0));
    generationSelect.replaceChildren(new Option('Tất cả', '0'));
    for (let generation = 1; generation <= maxGen; generation++) {
        generationSelect.add(new Option(`Đời thứ ${generation}`, String(generation)));
    }
    generationSelect.value = Array.from(generationSelect.options)
        .some(option => option.value === previousGeneration)
        ? previousGeneration
        : '0';
    generationSelect.onchange = () => {
        if (typeof window.prepareTreeFilterRender === 'function') {
            window.prepareTreeFilterRender();
        }
        renderTreeTab();
    };

    // 2. Lọc dữ liệu và Vẽ cây
    const selectedGen = parseInt(generationSelect.value) || 0;
    
    let dataToDraw;
    if (selectedGen > 0) {
        // Giữ các đời trước để có thể cuộn xem đầy đủ cây gia phả.
        const coreMembers = allMembers.filter(member => {
            const generation = parseInt(member.generation);
            return generation > 0 && generation <= selectedGen + 1;
        });
        
        // 2. Lấy ID của các thành viên cốt lõi này và ID của vợ/chồng họ để đảm bảo node gia đình không bị vỡ
        const memberIdsToShow = new Set();
        const spouseMap = new Map(); // Xử lý quan hệ vợ chồng 2 chiều
        allMembers.forEach(m => {
            if(m.pid) {
                spouseMap.set(String(m.id), String(m.pid));
                spouseMap.set(String(m.pid), String(m.id));
            }
        });

        coreMembers.forEach(m => {
            const memberId = String(m.id);
            memberIdsToShow.add(memberId); // Thêm chính họ
            const spouseId = spouseMap.get(memberId); // Thêm vợ/chồng của họ
            if (spouseId) memberIdsToShow.add(spouseId);
        });

        dataToDraw = allMembers.filter(m => memberIdsToShow.has(String(m.id)));
    } else {
        dataToDraw = allMembers; // Tùy chọn "Tất cả"
    }

    if (typeof drawTree === 'function') {
        drawTree(dataToDraw);
        const centerGeneration = selectedGen;
        if (centerGeneration > 0 && typeof window.focusTreeGeneration === 'function') {
            window.focusTreeGeneration(centerGeneration);
        }
    }

    const controls = document.querySelector('#tree-tab > .tree-controls');
    const branchSelect = controls?.querySelector('#tree-branch-filter');
    if (controls && branchSelect) {
        branchSelect.insertAdjacentElement('afterend', generationSelect);
    }
    if (controls && !document.getElementById('btn-reset-tree')) {
        const resetBtn = document.createElement('button');
        resetBtn.id = 'btn-reset-tree';
        resetBtn.className = 'btn-control tree-layout-control';
        resetBtn.title = 'Đặt lại cây gia phả';
        resetBtn.setAttribute('aria-label', 'Đặt lại cây gia phả');
        resetBtn.innerHTML = '<i class="fas fa-sync-alt"></i> <span class="btn-text">Đặt lại</span>';
        resetBtn.onclick = () => {
            generationSelect.value = '0';
            renderTreeTab();
        };
        controls.appendChild(resetBtn);
    }
    if (controls && !document.getElementById('btn-download-tree')) {
        const downloadBtn = document.createElement('button');
        downloadBtn.id = 'btn-download-tree';
        downloadBtn.className = 'btn-control tree-layout-control';
        downloadBtn.setAttribute('aria-label', 'Xuất cây gia phả thành PDF');
        downloadBtn.innerHTML = '<i class="fas fa-file-pdf"></i> <span class="btn-text">Xuất PDF</span>';
        downloadBtn.title = 'Tùy chọn và xuất PDF gia phả';
        downloadBtn.onclick = openGenealogyPdfOptionsModal;
        controls.appendChild(downloadBtn);
    }

    const searchBox = controls?.querySelector('.search-box');
    const photoToggle = controls?.querySelector('#tree-photos-toggle');
    if (searchBox && photoToggle) {
        controls.append(searchBox, photoToggle);
        if (backdropSelect) controls.append(backdropSelect);
    }

    // Luôn đặt nút Xuất PDF ở cuối thanh công cụ, sau lựa chọn hình nền.
    const downloadBtn = controls?.querySelector('#btn-download-tree');
    if (downloadBtn) controls.appendChild(downloadBtn);

    document.querySelectorAll('#tree-tab > .tree-controls select').forEach(select => {
        const isObsoleteGenerationSelect = Array.from(select.options)
            .some(option => option.textContent.trim() === '-- Chọn Đời --');
        if (isObsoleteGenerationSelect) select.remove();
    });

    // 3. Cập nhật ô tìm kiếm của cây
    const searchResults = document.getElementById('tree-search-results');
    if (searchInput) {
        searchInput.onkeyup = () => handleTreeSearch(searchInput, searchResults);
    }
}

// Hàm Đăng xuất: Xóa Token và Xóa Dữ liệu Cache
function logout() {
    [
        'token', 'authToken', 'familyData', 'inputBranch',
        'userRole', 'userName', 'userEmail', 'platformRole',
        'activeClanId', 'activeClanName'
    ].forEach(key => localStorage.removeItem(key));
    window.location.href = '/login.html';
}
// Đảm bảo hàm logout có thể gọi được từ bất kỳ đâu
window.logout = logout;

let currentContributionMember = null;

function openContributionModal(memberId = null, memberName = '') {
    const modal = document.getElementById('contribution-modal');
    if (!modal) return;

    currentContributionMember = memberId || currentContributionMember || null;
    const titleInput = document.getElementById('contribution-title');
    const memberNameInput = document.getElementById('contribution-member-name');
    const summaryInput = document.getElementById('contribution-summary');
    const reasonInput = document.getElementById('contribution-reason');
    const evidenceInput = document.getElementById('contribution-evidence');
    const typeInput = document.getElementById('contribution-type');

    if (titleInput) titleInput.value = memberName ? `Đề nghị cập nhật thông tin cho ${memberName}` : '';
    if (memberNameInput) memberNameInput.value = memberName || '';
    if (summaryInput) summaryInput.value = '';
    if (reasonInput) reasonInput.value = '';
    if (evidenceInput) evidenceInput.value = '';
    if (typeInput) typeInput.value = 'edit';

    modal.classList.add('active');
    modal.style.display = 'flex';
}

function closeContributionModal() {
    const modal = document.getElementById('contribution-modal');
    if (modal) {
        modal.classList.remove('active');
        modal.style.display = 'none';
    }
    currentContributionMember = null;
}

async function submitContributionRequest() {
    const title = document.getElementById('contribution-title')?.value?.trim();
    const type = document.getElementById('contribution-type')?.value || 'edit';
    const memberName = document.getElementById('contribution-member-name')?.value?.trim() || '';
    const summary = document.getElementById('contribution-summary')?.value?.trim();
    const reason = document.getElementById('contribution-reason')?.value?.trim();
    const evidence = document.getElementById('contribution-evidence')?.value?.trim();

    if (!title || !summary) {
        showToast('Vui lòng nhập tiêu đề và nội dung đề nghị cập nhật.', 'error');
        return;
    }

    try {
        const token = localStorage.getItem('token');
        const response = await fetch(`${API_URL}/api/contributions`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`
            },
            body: JSON.stringify({
                title,
                request_type: type,
                member_id: currentContributionMember || '',
                member_name: memberName,
                summary,
                reason,
                evidence
            })
        });

        const data = await response.json();
        if (!response.ok) {
            throw new Error(data.message || 'Không thể gửi đề nghị.');
        }

        closeContributionModal();
        await loadContributionRequests();
        showToast('Đề nghị cập nhật gia phả đã được gửi thành công. Quản trị viên sẽ xem xét.', 'success');
    } catch (error) {
        console.error('Lỗi gửi đề nghị:', error);
        showToast(error.message || 'Không thể gửi đề nghị.', 'error');
    }
}

async function loadContributionRequests() {
    const listContainer = document.getElementById('contributions-list');
    if (!listContainer) return;

    try {
        const token = localStorage.getItem('token');
        const response = await fetch(`${API_URL}/api/contributions`, {
            headers: { Authorization: `Bearer ${token}` }
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.message || 'Không thể tải danh sách đề nghị');
        renderContributionRequests(data.data || []);
    } catch (error) {
        console.error('Lỗi tải đề nghị:', error);
        listContainer.innerHTML = `<div style="background:#fff; border:1px solid #fecaca; color:#991b1b; border-radius:12px; padding:16px;">Không thể tải danh sách đề nghị: ${error.message}</div>`;
    }
}

function getContributionStatusMeta(status = 'pending') {
    const map = {
        pending: { label: 'Chờ duyệt', color: '#f59e0b', bg: '#fff7ed' },
        under_review: { label: 'Đang xác minh', color: '#2563eb', bg: '#eff6ff' },
        approved: { label: 'Đã duyệt', color: '#15803d', bg: '#ecfdf5' },
        rejected: { label: 'Từ chối', color: '#dc2626', bg: '#fef2f2' },
        needs_info: { label: 'Cần bổ sung', color: '#7c3aed', bg: '#f5f3ff' }
    };
    return map[status] || map.pending;
}

function renderContributionRequests(items) {
    const listContainer = document.getElementById('contributions-list');
    if (!listContainer) return;

    if (!items.length) {
        listContainer.innerHTML = `
            <div class="contribution-empty-state" style="background:#fff; border:1px dashed #fbbf24; border-radius:16px; padding:28px; text-align:center; color:#7c2d12;">
                <div style="font-size:32px; margin-bottom:10px;">📌</div>
                <h3 style="margin:0 0 8px;">Chưa có đề nghị nào</h3>
                <p style="margin:0;">Các đề nghị chỉnh sửa, bổ sung thông tin hoặc tư liệu mới sẽ xuất hiện tại đây.</p>
            </div>
        `;
        return;
    }

    const isCurrentUserAdmin = isAdmin();
    listContainer.innerHTML = items.map((item) => {
        const statusMeta = getContributionStatusMeta(item.status);
        const requestLabel = {
            edit: 'Chỉnh sửa thông tin',
            add: 'Bổ sung thành viên / thông tin',
            relationship: 'Bổ sung quan hệ gia đình',
            document: 'Gửi tư liệu / ảnh cũ'
        }[item.request_type] || 'Chỉnh sửa thông tin';
        const canDeleteContribution = ['approved', 'rejected'].includes(item.status);

        const adminActions = isCurrentUserAdmin ? `
            <div style="margin-top:16px; display:flex; gap:8px; flex-wrap:wrap;">
                <button type="button" class="btn-control" onclick="updateContributionStatus('${item._id}', 'under_review')" style="background:#dbeafe; color:#1d4ed8; border:none;">Đang xác minh</button>
                <button type="button" class="btn-control" onclick="updateContributionStatus('${item._id}', 'approved')" style="background:#dcfce7; color:#166534; border:none;">Duyệt</button>
                <button type="button" class="btn-control" onclick="updateContributionStatus('${item._id}', 'rejected')" style="background:#fee2e2; color:#991b1b; border:none;">Từ chối</button>
                ${canDeleteContribution ? `<button type="button" class="btn-control" onclick="deleteContributionRequest('${item._id}')" style="background:#f3f4f6; color:#374151; border:none;">Xóa đề nghị</button>` : ''}
            </div>
        ` : '';

        return `
            <div class="contribution-card" style="background:#fff; border:1px solid #f3d4b5; border-radius:16px; padding:18px; box-shadow:0 8px 22px rgba(0,0,0,0.04);">
                <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:12px; flex-wrap:wrap; margin-bottom:8px;">
                    <div>
                        <div class="contribution-card-label" style="font-size:12px; text-transform:uppercase; letter-spacing:0.08em; color:#9a5b1d; font-weight:700; margin-bottom:6px;">${requestLabel}</div>
                        <h3 class="contribution-card-title" style="margin:0; font-size:20px; color:#111827;">${escapeManagedUserText(item.title || 'Đề nghị cập nhật')}</h3>
                    </div>
                    <span class="contribution-status-badge" style="display:inline-block; padding:6px 10px; border-radius:999px; font-size:12px; font-weight:700; background:${statusMeta.bg}; color:${statusMeta.color};">${statusMeta.label}</span>
                </div>
                <div class="contribution-card-meta" style="display:grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap:12px; margin: 12px 0; font-size:13px; color:#4b5563;">
                    <div><strong>Người đóng góp:</strong> ${escapeManagedUserText(item.contributor_name || item.created_by_name || 'Không rõ')}</div>
                    <div><strong>Vai trò:</strong> ${escapeManagedUserText(item.contributor_role || 'viewer')}</div>
                    <div><strong>Thành viên:</strong> ${escapeManagedUserText(item.member_name || item.member_id || 'Không rõ')}</div>
                    <div><strong>Ngày gửi:</strong> ${new Date(item.created_at).toLocaleDateString('vi-VN')}</div>
                </div>
                <p class="contribution-summary" style="margin:0 0 10px; color:#374151; line-height:1.6;">${escapeManagedUserText(item.summary || 'Không có mô tả chi tiết.')}</p>
                ${item.reason ? `<p class="contribution-detail" style="margin:0 0 10px; color:#6b7280;"><strong>Lý do:</strong> ${escapeManagedUserText(item.reason)}</p>` : ''}
                ${item.evidence ? `<p class="contribution-detail" style="margin:0 0 10px; color:#6b7280;"><strong>Minh chứng:</strong> ${escapeManagedUserText(item.evidence)}</p>` : ''}
                ${item.review_note ? `<p class="contribution-review-note" style="margin:0; color:#4b5563; background:#f9fafb; border-radius:10px; padding:10px 12px;"><strong>Ghi chú quản trị:</strong> ${escapeManagedUserText(item.review_note)}</p>` : ''}
                ${adminActions}
            </div>
        `;
    }).join('');
}

async function updateContributionStatus(id, status) {
    try {
        const token = localStorage.getItem('token');
        const response = await fetch(`${API_URL}/api/contributions/${encodeURIComponent(id)}`, {
            method: 'PUT',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`
            },
            body: JSON.stringify({
                status,
                review_note: status === 'approved'
                    ? 'Đề nghị đã được duyệt và chuyển sang kiểm tra dữ liệu chính thức.'
                    : status === 'rejected'
                        ? 'Đề nghị bị từ chối do thiếu thông tin hoặc không khớp dữ liệu.'
                        : 'Đang kiểm tra và đối chiếu với hồ sơ gia phả.'
            })
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.message || 'Cập nhật trạng thái thất bại');
        await loadContributionRequests();
        showToast('Đã cập nhật trạng thái đề nghị.', 'success');
    } catch (error) {
        console.error('Lỗi cập nhật trạng thái đề nghị:', error);
        showToast(error.message || 'Không thể cập nhật trạng thái đề nghị.', 'error');
    }
}

async function deleteContributionRequest(id) {
    if (!confirm('Xóa đề nghị đã xử lý này khỏi danh sách? Hành động này không thể hoàn tác.')) return;

    try {
        const token = localStorage.getItem('token');
        const response = await fetch(`${API_URL}/api/contributions/${encodeURIComponent(id)}`, {
            method: 'DELETE',
            headers: { Authorization: `Bearer ${token}` }
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.message || 'Xóa đề nghị thất bại');
        await loadContributionRequests();
        showToast('Đã xóa đề nghị.', 'success');
    } catch (error) {
        console.error('Lỗi xóa đề nghị:', error);
        showToast(error.message || 'Không thể xóa đề nghị.', 'error');
    }
}

window.openContributionModal = openContributionModal;
window.closeContributionModal = closeContributionModal;
window.submitContributionRequest = submitContributionRequest;
window.updateContributionStatus = updateContributionStatus;
window.deleteContributionRequest = deleteContributionRequest;
function showGenerationMembers(generation) {
    currentGenerationFilter = String(generation);
    const membersTabBtn = document.querySelector('.tab-btn[data-target="#members-tab"]');
    if (membersTabBtn) {
        membersTabBtn.click();
    } else {
        renderMembersTab();
    }
}

function getBranchDisplayName(branchValue) {
    const branchMap = { '0': 'Tổ khảo', '1': 'Phái Nhất', '2': 'Phái Nhì', '3': 'Phái Ba', '4': 'Phái Bốn' };
    return branchMap[String(branchValue)] || (String(branchValue).trim() === 'Gốc' ? 'Gốc' : `Phái ${branchValue}`);
}

function updateMemberFilterStatus() {
    const header = document.querySelector('#members-tab .members-header');
    if (!header) return;

    let status = document.getElementById('member-filter-status');
    if (!status) {
        status = document.createElement('div');
        status.id = 'member-filter-status';
        status.style.display = 'inline-flex';
        status.style.alignItems = 'center';
        status.style.gap = '8px';
        status.style.padding = '6px 12px';
        status.style.borderRadius = '999px';
        status.style.background = '#fff7ed';
        status.style.border = '1px solid #fed7aa';
        status.style.color = '#9a3412';
        status.style.fontSize = '13px';
        status.style.fontWeight = '600';
        status.style.marginTop = '8px';
        status.style.width = 'fit-content';
        header.appendChild(status);
    }

    const parts = [];
    if (currentGenerationFilter != null && String(currentGenerationFilter).trim() !== '') {
        parts.push(`Đời thứ ${currentGenerationFilter}`);
    }
    if (currentBranchFilter != null && String(currentBranchFilter).trim() !== '') {
        const displayBranch = getBranchDisplayName(currentBranchFilter);
        if (String(currentBranchFilter) === '0' || displayBranch === 'Gốc') {
            parts.push(displayBranch);
        } else {
            parts.push(displayBranch);
        }
    }

    if (parts.length === 0) {
        status.style.display = 'none';
        status.textContent = '';
        return;
    }

    status.style.display = 'inline-flex';
    status.innerHTML = `<span style="color:#c2410c; font-weight:700;">Đang lọc:</span> ${parts.join(' • ')}`;
}

// --- HÀM MỚI: Đặt lại toàn bộ tìm kiếm (Cơ bản + Nâng cao + Lọc) ---
function showBranchMembers(branchName) {
    currentBranchFilter = String(branchName);
    const membersTabBtn = document.querySelector('.tab-btn[data-target="#members-tab"]');
    if (membersTabBtn) {
        membersTabBtn.click();
    } else {
        renderMembersTab();
    }
}

function resetAllSearch() {
    // Xóa trạng thái lọc nhanh theo đời/phái.
    currentGenerationFilter = null;
    currentBranchFilter = null;

    // Xóa cả từ khóa tìm kiếm và toàn bộ điều kiện trong bộ lọc nâng cao.
    const searchInput = document.getElementById('member-search-input');
    if (searchInput) searchInput.value = '';

    const defaults = {
        'member-filter-type': 'all',
        'adv-gen': '',
        'adv-branch': '',
        'adv-gender': '',
        'adv-status': '',
        'adv-job': '',
        'adv-address': ''
    };
    Object.entries(defaults).forEach(([id, defaultValue]) => {
        const field = document.getElementById(id);
        if (field) field.value = defaultValue;
    });

    // Chạy lại đúng một lần sau khi tất cả trạng thái đã được xóa.
    if (typeof window.executeMemberSearch === 'function') {
        window.executeMemberSearch();
    } else if (typeof renderMembersTab === 'function') {
        renderMembersTab();
    }

    updateMemberFilterStatus();
}
window.resetAllSearch = resetAllSearch;
window.resetAllSearch = resetAllSearch;

function createMemberFilterPanel() {
    if (document.getElementById('member-filter-panel')) return;
    const panel = document.createElement('section');
    panel.id = 'member-filter-panel';
    panel.className = 'member-filter-panel';
    panel.style.display = 'none';
    const generations = Array.from({length: 40}, (_, i) => '<option value="' + (i + 1) + '">Đời thứ ' + (i + 1) + '</option>').join('');
    panel.innerHTML =
      '<div class="member-filter-panel-head"><div class="member-filter-panel-heading"><strong>Bộ lọc thành viên</strong><span id="member-filter-result-count" class="member-filter-result-count" aria-live="polite">Tất cả thành viên: đang tính...</span></div><button type="button" class="member-filter-close" aria-label="Đóng bộ lọc" onclick="toggleMemberFilterPanel(false)">×</button></div>' +
      '<label class="member-filter-type-field">Đối tượng' +
      '<select id="member-filter-type"><option value="all">Tất cả thành viên</option><option value="bloodline">Huyết thống</option><option value="inlaw">Dâu/Rể</option></select></label>' +
      '<div class="member-filter-fields">' +
      '<label>Đời thứ<select id="adv-gen"><option value="">Tất cả</option>' + generations + '</select></label>' +
      '<label>Phái / Chi<select id="adv-branch"><option value="">Tất cả</option><option value="0">Gốc</option><option value="1">Phái Nhất</option><option value="2">Phái Nhì</option><option value="3">Phái Ba</option><option value="4">Phái Bốn</option></select></label>' +
      '<label>Giới tính<select id="adv-gender"><option value="">Tất cả</option><option value="Nam">Nam</option><option value="Nữ">Nữ</option></select></label>' +
      '<label>Trạng thái<select id="adv-status"><option value="">Tất cả</option><option value="alive">Còn sống</option><option value="deceased">Đã mất</option></select></label>' +
      '<label>Nghề nghiệp<input id="adv-job" type="search" placeholder="Nhập nghề nghiệp..."></label>' +
      '<label>Địa chỉ<input id="adv-address" type="search" placeholder="Nhập địa chỉ..."></label>' +
      '</div><div class="member-filter-panel-foot"><button type="button" class="member-filter-close-action" onclick="toggleMemberFilterPanel(false)"><i class="fas fa-check"></i> Đóng bộ lọc</button></div>';
    document.body.appendChild(panel);
    panel.querySelectorAll('select, input').forEach(field => {
        field.addEventListener('input', () => window.executeMemberSearch && window.executeMemberSearch());
        field.addEventListener('change', () => window.executeMemberSearch && window.executeMemberSearch());
    });
}
function toggleMemberFilterPanel(forceOpen) {
    createMemberFilterPanel();
    const panel = document.getElementById('member-filter-panel');
    if (!panel) return;
    const open = typeof forceOpen === 'boolean' ? forceOpen : panel.style.display === 'none';
    panel.style.display = open ? 'block' : 'none';
    const button = document.getElementById('btn-adv-search');
    if (button) {
        button.classList.toggle('active', open);
        button.setAttribute('aria-expanded', String(open));
    }
}
window.toggleMemberFilterPanel = toggleMemberFilterPanel;

function renderEmptyMembersMockup() {
    // Dòng họ chưa có thành viên: giữ nguyên thanh công cụ, tuyệt đối không dựng dữ liệu mẫu.
    const header = document.querySelector('#members-tab .members-header');
    if (header) header.style.display = '';

    const membersGrid = document.getElementById('membersGrid');
    if (!membersGrid) return;

    membersGrid.innerHTML = `
        <section class="members-empty-state" role="status" aria-live="polite"
            style="display:flex; flex-direction:column; align-items:center; justify-content:center; gap:12px; min-height:260px; padding:32px 20px; text-align:center; border:1px dashed var(--app-border, #64748b); border-radius:16px; background:var(--app-surface, rgba(148,163,184,.06));">
            <div aria-hidden="true" style="display:flex; align-items:center; justify-content:center; width:58px; height:58px; border-radius:50%; background:rgba(148,163,184,.12); color:var(--app-muted, #94a3b8); font-size:26px;">
                <i class="bi bi-people"></i>
            </div>
            <h2 style="margin:0; color:var(--app-text, inherit); font-size:20px; font-weight:750;">Dòng họ chưa có dữ liệu thành viên</h2>
            <p style="max-width:520px; margin:0; color:var(--app-muted, #94a3b8); line-height:1.65;">
                Vui lòng nhập dữ liệu GEDCOM hoặc thêm thành viên mới để bắt đầu xây dựng gia phả.
            </p>
        </section>
    `;
}

// --- ĐỐI CHIẾU CÁC HỒ SƠ CÓ KHẢ NĂNG TRÙNG LẶP ---
async function openMemberDuplicateReview() {
    if (!isAdmin()) {
        showToast('Chỉ quản trị viên mới được sử dụng chức năng này.', 'error');
        return;
    }
    let modal = document.getElementById('member-duplicate-modal');
    if (!modal) {
        modal = document.createElement('div');
        modal.id = 'member-duplicate-modal';
        modal.className = 'modal-overlay';
        modal.style.cssText = 'display:none;position:fixed;inset:0;z-index:10050;align-items:center;justify-content:center;padding:16px;background:rgba(0,0,0,.62);';
        modal.innerHTML = '<section role="dialog" aria-modal="true" aria-labelledby="member-duplicate-title" style="width:min(900px,100%);max-height:88vh;display:flex;flex-direction:column;overflow:hidden;background:var(--app-surface,#fff);color:var(--app-text,#172033);border:1px solid var(--app-border,#d1d5db);border-radius:14px;padding:18px;box-shadow:0 20px 60px rgba(0,0,0,.3)"><header style="display:flex;flex:0 0 auto;justify-content:space-between;align-items:center;gap:12px;padding-bottom:12px;border-bottom:1px solid var(--app-border,#d1d5db);background:var(--app-surface,#fff)"><div><h2 id="member-duplicate-title" style="margin:0">Phát hiện thành viên trùng lặp</h2><p id="member-duplicate-summary" style="margin:6px 0 0;color:var(--app-muted,#64748b)">Đang phân tích dữ liệu...</p></div><button type="button" id="member-duplicate-close" class="btn-control" style="flex:0 0 auto">Đóng</button></header><div id="member-duplicate-results" style="display:grid;flex:1 1 auto;min-height:0;gap:10px;margin-top:12px;padding:2px 4px 8px 0;overflow-y:auto;overscroll-behavior:contain"></div><p style="flex:0 0 auto;font-size:12px;color:var(--app-muted,#64748b);margin:10px 0 0;padding-top:10px;border-top:1px solid var(--app-border,#d1d5db)">Kết quả chỉ là gợi ý đối chiếu. Hệ thống không tự gộp, xóa hoặc sửa hồ sơ.</p></section>';
        document.body.appendChild(modal);
        modal.addEventListener('click', event => { if (event.target === modal || event.target.closest('#member-duplicate-close')) modal.style.display = 'none'; });
    }
    modal.style.display = 'flex';
    const summary = modal.querySelector('#member-duplicate-summary');
    const results = modal.querySelector('#member-duplicate-results');
    summary.textContent = 'Đang phân tích dữ liệu thành viên...';
    results.innerHTML = '';
    try {
        const response = await fetch(`${API_URL}/api/members/duplicate-candidates`, { headers: getManagedUserAuthHeaders() });
        const data = await response.json();
        if (!response.ok || !data.success) throw new Error(data.message || 'Không thể phân tích dữ liệu.');
        const counts = data.summary || {};
        summary.textContent = `Đã kiểm tra ${data.total_members} hồ sơ · ${data.total_pairs} cặp nghi vấn (Cao: ${counts.high || 0}, Trung bình: ${counts.medium || 0}, Thấp: ${counts.low || 0})`;
        if (!data.candidates?.length) {
            results.innerHTML = '<p style="padding:20px;text-align:center">Không phát hiện cặp hồ sơ trùng tên cần đối chiếu.</p>';
            return;
        }
        const esc = value => escapeManagedUserText(value == null || value === '' ? '—' : String(value));
        results.innerHTML = data.candidates.map((pair, index) => {
            const level = pair.level === 'high' ? 'Nghi vấn cao' : pair.level === 'medium' ? 'Nghi vấn trung bình' : 'Nghi vấn thấp';
            const color = pair.level === 'high' ? '#dc2626' : pair.level === 'medium' ? '#d97706' : '#64748b';
            const people = pair.members.map((person,personIndex) => `<article style="flex:1;min-width:220px;padding:12px;border:1px solid var(--app-border,#d1d5db);border-radius:9px"><strong>${esc(person.full_name)}</strong><div style="font-size:12px;color:var(--app-muted,#64748b);margin:5px 0">ID ${esc(person.id)} · ${esc(person.gender)} · Sinh: ${esc(person.birth_date)}</div><div style="font-size:12px">Đời: ${esc(person.generation)} · Chi/phái: ${esc(person.branch)}</div><div style="display:flex;gap:7px;flex-wrap:wrap;margin-top:9px"><button type="button" class="btn-control" data-duplicate-profile="${esc(person.id)}">Mở hồ sơ</button><button type="button" class="btn-control" data-merge-keep="${esc(person.id)}" data-merge-drop="${esc(pair.members[1-personIndex].id)}">Giữ hồ sơ này · xem trước gộp</button></div></article>`).join('');
            return `<section style="border:1px solid var(--app-border,#d1d5db);border-radius:11px;padding:12px"><div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:10px"><strong>Cặp ${index + 1}</strong><span style="font-weight:700;color:${color}">${level} · ${pair.score}%</span></div><div style="display:flex;gap:10px;flex-wrap:wrap">${people}</div><div style="font-size:12px;color:var(--app-muted,#64748b);margin-top:9px">Căn cứ: ${pair.reasons.map(esc).join(' · ')}</div></section>`;
        }).join('');
        results.querySelectorAll('[data-merge-keep]').forEach(button => button.addEventListener('click', () => {
            openMemberMergePreview(button.dataset.mergeKeep, button.dataset.mergeDrop, modal);
        }));
        results.querySelectorAll('[data-duplicate-profile]').forEach(button => button.addEventListener('click', () => {
            const person = allMembers.find(item => String(item.id) === String(button.dataset.duplicateProfile));
            if (person && typeof openMemberDetailPage === 'function') {
                modal.style.display = 'none';
                openMemberDetailPage(person.id);
            } else if (person && typeof openEditModal === 'function') {
                modal.style.display = 'none';
                openEditModal(person.id);
            }
        }));
    } catch (error) {
        console.error('Lỗi đối chiếu thành viên trùng lặp:', error);
        summary.textContent = 'Không thể hoàn tất phân tích.';
        results.innerHTML = `<p role="alert" style="color:#dc2626">${escapeManagedUserText(error.message || 'Đã xảy ra lỗi.')}</p>`;
    }
}

async function openMemberMergePreview(keepId,dropId,sourceModal){
 if(!isAdmin())return showToast('Chỉ quản trị viên mới được gộp hồ sơ.','error');let modal=document.getElementById('member-merge-preview-modal');
 if(!modal){modal=document.createElement('div');modal.id='member-merge-preview-modal';modal.className='modal-overlay';modal.style.cssText='display:none;position:fixed;inset:0;z-index:10060;align-items:center;justify-content:center;padding:16px;background:rgba(0,0,0,.68)';modal.innerHTML='<section role="dialog" aria-modal="true" style="width:min(680px,100%);max-height:88vh;overflow:auto;background:var(--app-surface,#fff);color:var(--app-text,#172033);border:1px solid var(--app-border,#d1d5db);border-radius:14px;padding:18px"><header style="display:flex;justify-content:space-between;gap:10px;align-items:center"><h3 style="margin:0">Xem trước gộp hồ sơ</h3><button type="button" class="btn-control" data-merge-close>Đóng</button></header><div id="member-merge-preview-content" style="margin-top:14px">Đang phân tích…</div></section>';document.body.appendChild(modal);modal.addEventListener('click',e=>{if(e.target===modal||e.target.closest('[data-merge-close]'))modal.style.display='none';});}
 modal.style.display='flex';const content=modal.querySelector('#member-merge-preview-content');content.textContent='Đang phân tích các quan hệ và dữ liệu cần chuyển…';
 try{const response=await fetch(`${API_URL}/api/members/merge-preview`,{method:'POST',headers:{...getManagedUserAuthHeaders(),'Content-Type':'application/json'},body:JSON.stringify({keepId,dropId})});const data=await response.json();if(!response.ok||!data.success)throw new Error(data.message||'Không thể xem trước gộp hồ sơ.');
 const p=data.preview,esc=v=>escapeManagedUserText(v==null||v===''?'—':String(v)),m=p.movedReferences||{},labels={'invalid-pair':'Hai hồ sơ được chọn không hợp lệ.','parent-conflict':'Hai hồ sơ có mã cha hoặc mẹ khác nhau ở cùng vị trí.','spouse-conflict':'Hai hồ sơ có liên kết vợ/chồng khác nhau.','same-parent':'Hồ sơ sau gộp có cùng mã cha và mẹ.','dependent-same-parent':'Một thành viên liên quan sẽ có cùng mã cha và mẹ.','dependent-self-parent':'Việc gộp tạo liên kết tự làm cha/mẹ.','self-parent':'Hồ sơ sau gộp tự trỏ tới chính mình.','parent-cycle':'Việc gộp tạo vòng lặp trong phả hệ.'};
 const warnings=(p.warnings||[]).map(w=>`<li>${esc(labels[w]||w)}</li>`).join(''),fills=(p.fills||[]).map(x=>`<li><strong>${esc(x.field)}</strong>: sẽ bổ sung thông tin còn thiếu</li>`).join('');
 content.innerHTML=`<p><strong>Giữ lại:</strong> ${esc(p.keep.full_name)} (ID ${esc(p.keep.id)})</p><p><strong>Gộp vào và xóa hồ sơ nguồn:</strong> ${esc(p.drop.full_name)} (ID ${esc(p.drop.id)})</p><h4>Thông tin sẽ bổ sung</h4>${fills?`<ul>${fills}</ul>`:'<p>Không có trường thông tin trống cần bổ sung.</p>'}<h4>Liên kết sẽ chuyển</h4><ul><li>Hồ sơ thành viên: ${Number(m.members)||0}</li><li>Điểm bản đồ: ${Number(m.mapFeatures)||0}</li><li>Tư liệu: ${Number(m.archiveItems)||0}</li><li>Mốc tiểu sử: ${Number(m.timelines)||0}</li><li>Phiếu đóng góp: ${Number(m.contributionRequests)||0}</li></ul>${warnings?`<div role="alert" style="padding:12px;border:1px solid #dc2626;border-radius:9px;color:#dc2626"><strong>Chưa thể gộp an toàn</strong><ul>${warnings}</ul></div>`:`<p style="font-size:13px;color:var(--app-muted,#64748b)">Hãy tạo bản sao lưu trước khi gộp. Hồ sơ nguồn sẽ bị xóa; thao tác hoàn tác đầy đủ không được hỗ trợ.</p><label for="member-merge-confirm-name">Nhập chính xác họ tên hồ sơ nguồn để xác nhận</label><input id="member-merge-confirm-name" class="form-control" autocomplete="off" style="margin:7px 0 12px"><label style="display:flex;align-items:flex-start;gap:8px;margin:8px 0 12px"><input id="member-merge-backup-confirm" type="checkbox" style="margin-top:3px"> Tôi xác nhận đã tạo bản sao lưu dữ liệu gần nhất.</label><button type="button" id="member-merge-confirm" class="btn btn-danger" disabled>Gộp hồ sơ và chuyển dữ liệu</button>`}`;
 if(!warnings){const input=content.querySelector('#member-merge-confirm-name'),backup=content.querySelector('#member-merge-backup-confirm'),confirm=content.querySelector('#member-merge-confirm'),update=()=>{confirm.disabled=input.value.trim()!==String(p.drop.full_name||'').trim()||!backup.checked;};input.addEventListener('input',update);backup.addEventListener('change',update);
 confirm.addEventListener('click',async()=>{confirm.disabled=true;confirm.textContent='Đang gộp…';try{const merged=await fetch(`${API_URL}/api/members/merge`,{method:'POST',headers:{...getManagedUserAuthHeaders(),'Content-Type':'application/json'},body:JSON.stringify({keepId,dropId,confirmName:input.value.trim()})}),result=await merged.json();if(!merged.ok||!result.success)throw new Error(result.message||'Gộp hồ sơ thất bại.');
 content.innerHTML=`<p><strong>Đã gộp thành công.</strong></p><p>${esc(result.message)}</p><p>Đã chuyển ${Number(result.movedReferences?.members)||0} liên kết thành viên, ${Number(result.movedReferences?.mapFeatures)||0} điểm bản đồ, ${Number(result.movedReferences?.archiveItems)||0} tư liệu, ${Number(result.movedReferences?.timelines)||0} mốc tiểu sử và ${Number(result.movedReferences?.contributionRequests)||0} phiếu đóng góp.</p><button type="button" class="btn btn-primary" data-merge-reload>Tải lại ứng dụng</button>`;content.querySelector('[data-merge-reload]').addEventListener('click',()=>window.location.reload());if(sourceModal)sourceModal.style.display='none';showToast('Đã gộp hồ sơ. Hãy kiểm tra và đồng bộ Google Sheets.','success');
 }catch(e){showToast(e.message,'error');confirm.disabled=false;confirm.textContent='Gộp hồ sơ và chuyển dữ liệu';}});}
 }catch(e){content.innerHTML=`<p role="alert">${escapeManagedUserText(e.message)}</p>`;}
}

// Hàm render tab Thành viên (Bổ sung hàm bị thiếu)
function renderMembersTab() {
    if (allMembers.length === 0) {
        renderEmptyMembersMockup();
        return;
    }

    // --- BỔ SUNG: Khôi phục các nút chức năng trong Header của Tab Thành viên ---
    const header = document.querySelector('#members-tab .members-header');
    // Kiểm tra xem đã có nút chưa để tránh tạo trùng
    if (header && !document.getElementById('btn-adv-search')) {
        const addBtn = header.querySelector('.btn-add'); // Nút Thêm thành viên (đã có sẵn)
        // --- YÊU CẦU: Đổi chữ và icon cho nút Thêm ---
        if (addBtn) {
            // Thay đổi text và icon, giữ lại class để CSS hoạt động
            addBtn.innerHTML = '<i class="fas fa-plus"></i><span class="btn-text"> Thêm mới</span>';
        }

        const batchPhotoButton = document.getElementById('btn-batch-member-photos');
        if (batchPhotoButton) {
            const hasEditScope = isAdmin() || allMembers.some(member => canEditTreeMember(member.id));
            batchPhotoButton.style.display = hasEditScope ? 'inline-flex' : 'none';
            const batchLabel = batchPhotoButton.querySelector('.btn-text');
            if (batchLabel) batchLabel.textContent = ' Up ảnh';
        }
        const searchBar = header.querySelector('.search-bar');

        // 1. Nút Tìm nâng cao
        const advBtn = document.createElement('button');
        advBtn.id = 'btn-adv-search';
        advBtn.innerHTML = '<i class="fas fa-filter"></i><span class="btn-text"> Bộ lọc</span>';
        advBtn.title = 'Mở bộ lọc thành viên';
        advBtn.className = 'btn-control';
        advBtn.onclick = () => toggleMemberFilterPanel();
        
        // 2. Nút Đặt lại (Mới) - Áp dụng chung cho mọi tìm kiếm
        const resetBtn = document.createElement('button');
        resetBtn.id = 'btn-reset-all';
        resetBtn.innerHTML = '<i class="fas fa-sync-alt"></i><span class="btn-text"> Load lại</span>';
        resetBtn.title = 'Tải lại danh sách và xóa các tiêu chí tìm kiếm, lọc';
        resetBtn.className = 'btn-control';
        resetBtn.style.color = '#f59e0b'; // Màu cam
        resetBtn.onclick = resetAllSearch;

        // Chèn vào trước nút Thêm thành viên
        header.insertBefore(advBtn, addBtn);
        header.insertBefore(resetBtn, addBtn);
    }

    if (header && isAdmin() && !document.getElementById('btn-member-duplicate-review')) {
        const duplicateButton = document.createElement('button');
        duplicateButton.id = 'btn-member-duplicate-review';
        duplicateButton.type = 'button';
        duplicateButton.className = 'btn-control';
        duplicateButton.innerHTML = '<i class="fas fa-copy" aria-hidden="true"></i><span class="btn-text"> Check trùng</span>';
        duplicateButton.title = 'Phân tích các hồ sơ có khả năng trùng lặp';
        duplicateButton.addEventListener('click', openMemberDuplicateReview);
        const addButton = header.querySelector('.btn-add');
        header.insertBefore(duplicateButton, addButton || null);
    }

    createMemberFilterPanel();

    const memberImageBatchStatusLabels = {
        ready: 'Sẵn sàng',
        invalid: 'Không phải ảnh JPG/PNG/WEBP',
        unmatched: 'Không tìm thấy mã thành viên',
        duplicate: 'Trùng mã — bỏ qua',
        'too-large': 'Vượt quá 10 MB',
        forbidden: 'Ngoài phạm vi được sửa',
        'already-has-image': 'Đã có ảnh trên website — bỏ qua',
        uploading: 'Đang tải...',
        uploaded: 'Đã cập nhật',
        failed: 'Tải thất bại'
    };

    function openMemberImageBatch() {
        if (!isAdmin() && !getInputBranch()) {
            showToast('Bạn không có quyền cập nhật ảnh thành viên.', 'error');
            return;
        }
        const modal = document.getElementById('member-image-batch-modal');
        const input = document.getElementById('member-image-folder-input');
        if (!modal || !input) return;

        clearMemberImageBatchPreview();
        input.value = '';
        const filesInput = document.getElementById('member-image-files-input');
        filesInput.value = '';
        setMemberImageBatchPickersDisabled(false);
        document.getElementById('member-image-batch-summary').innerHTML =
            '<div class="member-image-batch-empty">Chưa chọn ảnh. Chọn thư mục hoặc nhiều ảnh ở phía trên để bắt đầu.</div>';
        document.getElementById('member-image-batch-progress').textContent = '';
        const startButton = document.getElementById('btn-start-member-image-batch');
        startButton.disabled = true;
        startButton.textContent = 'Tải ảnh';
        document.querySelector('#member-image-batch-modal .btn-cancel').textContent = 'Đóng';
        modal.style.display = 'flex';
    }

    function setMemberImageBatchPickersDisabled(disabled) {
        ['member-image-folder-input', 'member-image-files-input'].forEach(id => {
            const input = document.getElementById(id);
            if (!input) return;
            input.disabled = disabled;
            const picker = input.closest('.member-image-batch-folder-picker');
            if (picker) {
                picker.classList.toggle('is-disabled', disabled);
                picker.setAttribute('aria-disabled', String(disabled));
            }
        });
    }

    function closeMemberImageBatch() {
        if (memberImageBatchInFlight) {
            showToast('Vui lòng đợi tải xong các ảnh đang xử lý.', 'error');
            return;
        }
        const modal = document.getElementById('member-image-batch-modal');
        if (modal) modal.style.display = 'none';
        clearMemberImageBatchPreview();
    }

    function clearMemberImageBatchPreview() {
        memberImageBatchObjectUrls.forEach(url => URL.revokeObjectURL(url));
        memberImageBatchObjectUrls = [];
        memberImageBatchEntries = [];
        const list = document.getElementById('member-image-batch-list');
        if (list) list.replaceChildren();
    }

    function previewMemberImageBatch(files) {
        clearMemberImageBatchPreview();
        if (!files || files.length === 0) {
            document.getElementById('member-image-batch-summary').innerHTML =
                '<div class="member-image-batch-empty">Chưa nhận được ảnh. Hãy thử chọn nhiều ảnh hoặc kiểm tra thư mục đã chọn.</div>';
            document.getElementById('btn-start-member-image-batch').disabled = true;
            return;
        }
        memberImageBatchEntries = window.mapMemberImageFiles(
            files,
            allMembers,
            memberId => canEditTreeMember(memberId)
        );
        memberImageBatchEntries.sort((a, b) => {
            if (a.member && b.member) {
                return String(a.member.id).localeCompare(String(b.member.id), undefined, { numeric: true });
            }
            if (a.member) return -1;
            if (b.member) return 1;
            return a.file.name.localeCompare(b.file.name, undefined, { numeric: true });
        });

        const readyCount = memberImageBatchEntries.filter(entry => entry.status === 'ready').length;
        updateMemberImageBatchSummary();

        const list = document.getElementById('member-image-batch-list');
        const displayEntries = memberImageBatchEntries;
        displayEntries.forEach((entry, index) => {
            const row = document.createElement('div');
            row.className = 'member-image-batch-row';
            row.dataset.batchIndex = String(index);

            const thumbnail = index < 100
                ? document.createElement('img')
                : document.createElement('div');
            const thumbnailWrapper = document.createElement('div');
            thumbnailWrapper.className = 'member-image-batch-thumbnail';
            if (index < 100) {
                const objectUrl = URL.createObjectURL(entry.file);
                memberImageBatchObjectUrls.push(objectUrl);
                thumbnail.src = objectUrl;
                thumbnail.alt = '';
            } else {
                thumbnail.className = 'member-image-batch-placeholder';
            }
            thumbnailWrapper.appendChild(thumbnail);
            const thumbnailStatus = document.createElement('span');
            thumbnailStatus.className = 'member-image-batch-thumbnail-status';
            thumbnailStatus.setAttribute('aria-hidden', 'true');
            thumbnailWrapper.appendChild(thumbnailStatus);

            const detail = document.createElement('div');
            detail.className = 'member-image-batch-detail';
            const title = document.createElement('strong');
            title.textContent = entry.member
                ? `${entry.member.full_name} (${entry.member.id})`
                : entry.file.name;
            const fileName = document.createElement('span');
            fileName.textContent = entry.member ? entry.file.name : '';
            detail.append(title, fileName);

            const status = document.createElement('span');
            status.className = `member-image-batch-status ${entry.status}`;
            status.textContent = memberImageBatchStatusLabels[entry.status];
            row.append(thumbnailWrapper, detail, status);
            list.appendChild(row);
            entry.row = row;
            entry.statusElement = status;
            entry.thumbnailStatusElement = thumbnailStatus;
            updateMemberImageBatchRow(entry);
        });
        const startButton = document.getElementById('btn-start-member-image-batch');
        startButton.disabled = readyCount === 0;
        startButton.textContent = readyCount ? `Tải lên ${readyCount} ảnh` : 'Không có ảnh để tải';
    }

    function updateMemberImageBatchSummary(completed = false, totalUploaded = 0) {
        const summary = document.getElementById('member-image-batch-summary');
        if (!summary) return;

        const total = memberImageBatchEntries.length;
        const readyCount = memberImageBatchEntries.filter(entry => entry.status === 'ready').length;
        const skippedCount = completed
            ? total - totalUploaded
            : total - readyCount;
        const middleValue = completed ? totalUploaded : readyCount;
        const middleLabel = completed ? 'Đã cập nhật' : 'Sẵn sàng tải';
        const skippedLabel = completed ? 'Bỏ qua / lỗi' : 'Sẽ bỏ qua';

        summary.innerHTML = `
            <div class="member-image-batch-stat">
                <strong>${total}</strong><span>Đã chọn</span>
            </div>
            <div class="member-image-batch-stat ${completed ? 'uploaded' : 'ready'}">
                <strong>${middleValue}</strong><span>${middleLabel}</span>
            </div>
            <div class="member-image-batch-stat skipped">
                <strong>${skippedCount}</strong><span>${skippedLabel}</span>
            </div>
            <p class="member-image-batch-summary-note">
                ${completed
                    ? `Đã xử lý xong ${total} ảnh. ${skippedCount} ảnh được bỏ qua hoặc tải thất bại.`
                    : readyCount
                    ? 'Danh sách bên dưới đã sắp theo mã thành viên.'
                    : 'Không có ảnh nào đủ điều kiện tải. Xem trạng thái từng ảnh bên dưới.'}
            </p>
        `;
    }

    async function startMemberImageBatch() {
        if (memberImageBatchInFlight) return;
        const readyEntries = memberImageBatchEntries.filter(entry => entry.status === 'ready');
        if (!readyEntries.length) return;

        memberImageBatchInFlight = true;
        const startButton = document.getElementById('btn-start-member-image-batch');
        const closeButton = document.querySelector('#member-image-batch-modal .btn-cancel');
        startButton.disabled = true;
        closeButton.disabled = true;
        setMemberImageBatchPickersDisabled(true);
        startButton.textContent = 'Đang tải...';
        let uploaded = 0;
        let failed = 0;
        const progress = document.getElementById('member-image-batch-progress');

        for (const [index, entry] of readyEntries.entries()) {
            entry.status = 'uploading';
            updateMemberImageBatchRow(entry);
            progress.textContent = `Đang tải ${index + 1}/${readyEntries.length}: ${entry.member.full_name}`;

            try {
                const formData = new FormData();
                formData.append('image', entry.file, entry.file.name);
                const response = await fetch(
                    `${API_URL}/api/members/${encodeURIComponent(entry.member.id)}/image`,
                    {
                        method: 'POST',
                        headers: { Authorization: `Bearer ${localStorage.getItem('token')}` },
                        body: formData
                    }
                );
                const data = await response.json();
                if (!response.ok) throw new Error(data.message || `HTTP ${response.status}`);

                const memberIndex = allMembers.findIndex(member => String(member.id) === String(data.id));
                if (memberIndex !== -1) allMembers[memberIndex] = data;
                entry.status = 'uploaded';
                uploaded++;
            } catch (error) {
                console.error(`Lỗi tải ảnh cho ${entry.member.id}:`, error);
                entry.status = 'failed';
                entry.error = error.message;
                failed++;
            }
            updateMemberImageBatchRow(entry);
        }

        let renderFailed = false;
        try {
            localStorage.setItem('familyData', JSON.stringify(allMembers));
            renderData(allMembers);
        } catch (error) {
            renderFailed = true;
            console.error('Đã tải ảnh nhưng không thể cập nhật giao diện:', error);
        }
        progress.textContent = `Hoàn tất: ${uploaded} ảnh đã cập nhật${failed ? `, ${failed} ảnh thất bại` : ''}.`;
        updateMemberImageBatchSummary(true, uploaded);
        showToast(
            renderFailed
                ? `Đã tải ${uploaded} ảnh lên nhưng chưa cập nhật được giao diện. Vui lòng tải lại trang.`
                : failed
                ? `Đã cập nhật ${uploaded}/${readyEntries.length} ảnh. Xem chi tiết các ảnh thất bại bên trên.`
                : `Đã cập nhật ${uploaded} ảnh thành viên.`,
            renderFailed || failed ? 'error' : 'success'
        );
        memberImageBatchInFlight = false;
        document.getElementById('member-image-folder-input').value = '';
        document.getElementById('member-image-files-input').value = '';
        setMemberImageBatchPickersDisabled(false);
        closeMemberImageBatch();
    }

    function updateMemberImageBatchRow(entry) {
        if (entry.statusElement) {
            entry.statusElement.className = `member-image-batch-status ${entry.status}`;
            entry.statusElement.textContent = memberImageBatchStatusLabels[entry.status] +
                (entry.error ? `: ${entry.error}` : '');
        }
        if (entry.thumbnailStatusElement) {
            const isUploaded = entry.status === 'uploaded' || entry.status === 'already-has-image';
            const isReady = entry.status === 'ready';
            entry.thumbnailStatusElement.className = `member-image-batch-thumbnail-status ${
                isUploaded ? 'uploaded' : isReady ? 'ready' : ''
            }`;
            entry.thumbnailStatusElement.textContent = isUploaded ? '✓' : isReady ? '↑' : '';
            entry.thumbnailStatusElement.title = isUploaded
                ? 'Mã thành viên này đã có ảnh trên website'
                : isReady ? 'Ảnh chưa tải lên' : '';
        }
    }

    window.openMemberImageBatch = openMemberImageBatch;
    window.closeMemberImageBatch = closeMemberImageBatch;
    window.previewMemberImageBatch = previewMemberImageBatch;
    window.startMemberImageBatch = startMemberImageBatch;
    // --- FIX: Thay thế nút X bằng cụm nút Tìm kiếm & Làm mới (Layout cùng hàng) ---
    updateMemberFilterStatus();

    const searchInput = document.getElementById('member-search-input');
    const searchContainer = searchInput ? searchInput.parentElement : null;

    // Cấu hình lại giao diện ô tìm kiếm (chỉ chạy 1 lần)
    if (searchContainer && !searchContainer.dataset.styled) {
        searchContainer.dataset.styled = 'true';
        
        // 1. Cấu hình lại container để xếp ngang
        searchContainer.style.display = 'flex';
        searchContainer.style.alignItems = 'center';
        searchContainer.style.gap = '8px'; // Khoảng cách giữa các phần tử
        searchContainer.style.position = 'relative';
        
        // 2. Dọn dẹp sạch sẽ: Xóa tất cả icon cũ (kính lúp, mũi tên rác) bên trong container
        const oldIcons = searchContainer.querySelectorAll('i');
        oldIcons.forEach(icon => icon.remove());

        // 3. Chỉnh lại input: Giảm chiều ngang, bỏ padding thừa
        if (searchInput) {
            searchInput.style.paddingLeft = '12px'; 
            searchInput.style.paddingRight = '12px';
            searchInput.style.width = 'auto'; // Reset width
            searchInput.style.flex = '1'; // Chiếm phần không gian còn lại
        }
    }

    // Ẩn nút "Thêm thành viên" nếu không phải Admin
    const isBranch = !!getInputBranch();
    const addMemberBtn = document.querySelector('#members-tab .btn-add');
    if (addMemberBtn && !isAdmin() && !isBranch) {
        addMemberBtn.style.setProperty('display', 'none', 'important');
        addMemberBtn.remove(); // Xóa hoàn toàn khỏi HTML
    }

    // --- HÀM XỬ LÝ TÌM KIẾM CHUNG (Thay thế filterMembers cũ) ---
    const executeSearch = () => {
        const searchInput = document.getElementById('member-search-input');
        const query = normalizeVietnameseSearchText(searchInput ? searchInput.value : '');

        // Khi có từ khóa, ưu tiên tìm trên TOÀN BỘ thành viên,
        // bỏ qua mọi tiêu chí lọc đang được chọn.
        if (query) {
            const searchResults = allMembers.filter(m => {
                if (!m || typeof m !== 'object') return false;
                const name = normalizeVietnameseSearchText(m.full_name || '');
                const id = String(m.id ?? '').trim().toLocaleLowerCase('vi');
                return name.includes(query) || id.includes(query);
            });
            renderMemberList(searchResults);
            const count = document.getElementById('member-filter-result-count');
            if (count) count.textContent = 'Tìm kiếm: ' + searchResults.length.toLocaleString('vi-VN') + ' người';
            return;
        }

        // Chỉ áp dụng bộ lọc khi ô tìm kiếm đang để trống.
        const filterSelect = document.getElementById('member-filter-type');
        const filterType = filterSelect ? filterSelect.value : 'all';
        const generationFilter = currentGenerationFilter;
        const branchFilter = currentBranchFilter;
        const value = id => document.getElementById(id)?.value ?? '';
        const adv = {
            generation: value('adv-gen'), branch: value('adv-branch'),
            gender: value('adv-gender'), status: value('adv-status'),
            job: normalizeVietnameseSearchText(value('adv-job')), 
            address: normalizeVietnameseSearchText(value('adv-address'))
        };
        const filteredMembers = allMembers.filter(m => {
            if (!m || typeof m !== 'object') return false;
            const memberBranch = (!m.branch || String(m.branch).trim() === '' || String(m.branch).trim() === '0' || String(m.branch).trim() === 'Gốc') ? '0' : String(m.branch).trim();
            const matchesGeneration = generationFilter == null || String(m.generation) === String(generationFilter);
            const matchesBranch = branchFilter == null || memberBranch === String(branchFilter);
            const gen = parseInt(m.generation) || 0;
            const isInLaw = !!m.pid && !m.fid && !m.mid && gen > 1;
            const matchesType = filterType === 'bloodline' ? !isInLaw : filterType === 'inlaw' ? isInLaw : true;
            const deceased = typeof isMemberDeceased === 'function' && isMemberDeceased(m);
            return matchesGeneration && matchesBranch && matchesType &&
                (!adv.generation || String(m.generation) === adv.generation) &&
                (!adv.branch || memberBranch === adv.branch) &&
                (!adv.gender || String(m.gender || '') === adv.gender) &&
                (!adv.status || (adv.status === 'deceased' ? deceased : !deceased)) &&
                (!adv.job || normalizeVietnameseSearchText(m.job || '').includes(adv.job)) &&
                (!adv.address || normalizeVietnameseSearchText(m.address || '').includes(adv.address));
        });
        renderMemberList(filteredMembers);
        const count = document.getElementById('member-filter-result-count');
        if (count) {
            const branchNames = {'0': 'Gốc', '1': 'Phái Nhất', '2': 'Phái Nhì', '3': 'Phái Ba', '4': 'Phái Bốn'};
            const conditions = [];
            if (branchFilter != null) conditions.push(branchNames[String(branchFilter)] || ('Phái ' + branchFilter));
            if (adv.branch) conditions.push(branchNames[String(adv.branch)] || ('Phái ' + adv.branch));
            if (generationFilter != null) conditions.push('Đời thứ ' + generationFilter);
            if (adv.generation) conditions.push('Đời thứ ' + adv.generation);
            if (filterType === 'bloodline') conditions.push('Huyết thống');
            else if (filterType === 'inlaw') conditions.push('Dâu/Rể');
            if (adv.gender) conditions.push(adv.gender);
            if (adv.status === 'deceased') conditions.push('Đã mất');
            else if (adv.status === 'alive') conditions.push('Còn sống');
            if (adv.job) conditions.push('Nghề nghiệp: ' + value('adv-job').trim());
            if (adv.address) conditions.push('Địa chỉ: ' + value('adv-address').trim());
            const conditionLabel = conditions.length ? conditions.join(' · ') : 'Tất cả thành viên';
            count.textContent = conditionLabel + ': ' + filteredMembers.length.toLocaleString('vi-VN') + ' người';
        }
    };
    window.executeMemberSearch = executeSearch;

    // Gắn sự kiện tìm kiếm ngay khi gõ (Live Search)
    if (searchInput) {
        searchInput.oninput = () => executeSearch();
    }
    
    // Gắn sự kiện khi đổi dropdown loại thành viên
    const filterSelect = document.getElementById('member-filter-type');
    if (filterSelect) filterSelect.onchange = executeSearch;

    executeSearch(); // Render lần đầu
}

// Xử lý sự kiện double-click trên thành viên: mở form sửa (Admin/Trưởng phái) hoặc form xem (Khách)
function handleMemberDblClick(memberId, event) {
    if (event) {
        if (typeof event.stopPropagation === 'function') event.stopPropagation();
        if (typeof event.preventDefault === 'function') event.preventDefault();
    }
    const m = allMembers.find(x => String(x.id) === String(memberId));
    if (!m) return;

    // --- PHÂN QUYỀN: Admin mở form Sửa, Khách mở form Xem ---
    // Cho phép Trưởng phái sửa thành viên của mình
    const branchCode = getInputBranch();
    const isBranch = !!branchCode;

    let canEdit = isAdmin();
    if (isBranch) {
        if (String(m.branch) === String(branchCode)) canEdit = true;
    }

    if (canEdit) {
        openEditModal(m.id);
    } else {
        openViewMemberModal(m.id);
    }
}
window.handleMemberDblClick = handleMemberDblClick;

// Phân biệt nhấp đơn/nhấp đúp trên desktop và chạm đơn/chạm hai lần trên điện thoại.
const memberNameClickTimers = new Map();
const memberNameTouchStates = new Map();

// Nhấn tên thành viên mở trang hồ sơ chi tiết trên cả máy tính và điện thoại.


window.handleMemberCardNameClick = function(memberId, event) {
    if (event) {
        event.preventDefault();
        event.stopPropagation();
    }
    const member = allMembers.find(item => String(item.id) === String(memberId));
    if (!member) {
        if (typeof showToast === 'function') showToast('Không tìm thấy hồ sơ thành viên.', 'warning');
        return;
    }
    openMemberDetailPage(member.id);
};

// Xử lý trực tiếp dblclick trên chính tên thành viên.
// Không phụ thuộc sự kiện phải nổi lên tới thẻ cha.
window.handleMemberCardNameDblClick = function(memberId, event) {
    if (!event || event.type !== 'dblclick' || !event.isTrusted) return;
    event.preventDefault();
    event.stopPropagation();

    const key = String(memberId);
    const pendingClick = memberNameClickTimers.get(key);
    if (pendingClick) {
        clearTimeout(pendingClick);
        memberNameClickTimers.delete(key);
    }

    const member = allMembers.find(item => String(item.id) === key);
    if (!member) return;

    const branchCode = getInputBranch();
    const canEdit = isAdmin() || (!!branchCode && String(member.branch) === String(branchCode));
    if (canEdit) {
        window.openEditModal(member.id, event);
    } else {
        openViewMemberModal(member.id);
    }
};

// Định vị và nhảy đến thẻ thành viên trong tab Thành viên
window.jumpToMemberCard = function(memberId, event) {
    if (event) {
        if (typeof event.preventDefault === 'function') event.preventDefault();
        if (typeof event.stopPropagation === 'function') event.stopPropagation();
    }
    if (!memberId) return;

    const member = allMembers.find(m => String(m.id) === String(memberId));
    if (!member) {
        if (typeof showToast === 'function') showToast('Không tìm thấy thông tin thành viên.', 'warning');
        return;
    }

    // Đóng các modal nếu đang mở
    if (typeof closeModal === 'function') closeModal();
    const viewModal = document.getElementById('view-member-modal');
    if (viewModal) viewModal.style.display = 'none';

    // Chuyển sang tab Thành viên nếu chưa ở tab này
    const membersTabBtn = document.querySelector('.tab-btn[data-target="#members-tab"]');
    if (membersTabBtn && !membersTabBtn.classList.contains('active')) {
        membersTabBtn.click();
    }

    // Kiểm tra xem thành viên này có trong danh sách phân trang hiện tại không
    let targetIndex = pagination.data.findIndex(m => String(m.id) === String(memberId));

    // Nếu thành viên không nằm trong danh sách đang hiển thị (do bộ lọc/tìm kiếm)
    if (targetIndex === -1) {
        if (typeof resetAllSearch === 'function') {
            resetAllSearch();
        } else {
            renderMemberList(allMembers);
        }
        targetIndex = pagination.data.findIndex(m => String(m.id) === String(memberId));
    }

    // Chuyển đến đúng trang chứa thành viên
    if (targetIndex !== -1) {
        const targetPage = Math.floor(targetIndex / pagination.itemsPerPage) + 1;
        if (pagination.currentPage !== targetPage) {
            pagination.currentPage = targetPage;
            renderPagination();
        }
    }

    // Cuộn tới thẻ và làm nổi bật.
    // Ghi nhận thời điểm ngay khi nhận yêu cầu để nhiều click liên tiếp
    // không cùng vượt qua kiểm tra chống lặp trong các setTimeout.
    const toastKey = String(memberId);
    const now = Date.now();
    const lastToast = window.jumpToMemberCard._lastToast || {};
    if (lastToast.memberId === toastKey && now - lastToast.timestamp < 2000) {
        return;
    }
    window.jumpToMemberCard._lastToast = {
        memberId: toastKey,
        timestamp: now
    };

    setTimeout(() => {
        const targetFound = scrollToAndHighlight(`member-card-${memberId}`);
        const memberName = escapeManagedUserText(member.full_name || 'thành viên');
        showToast(
            targetFound
                ? `Đã chuyển đến thẻ của ${memberName}.`
                : `Không tìm thấy thẻ của ${memberName}.`,
            targetFound ? 'success' : 'warning'
        );
    }, 120);
};

// 3. Render danh sách thành viên (Sidebar)
function renderMemberList(members) {
    const container = document.getElementById('membersGrid');
    if (!container) return;
    
    const validMembers = Array.isArray(members)
        ? members.filter(member => member && typeof member === 'object')
        : [];
    currentDisplayedMembers = validMembers; // Cập nhật danh sách hiện tại để dùng cho xuất PDF
    container.innerHTML = ''; // Xóa danh sách cũ trước khi render lại
    
    const sortedMembers = window.sortMembersByCardOrder(validMembers, allMembers);

    // Cập nhật dữ liệu phân trang và render trang đầu tiên
    pagination.data = sortedMembers;
    pagination.currentPage = 1;
    renderPagination();
}

function renderPagination() {
    const container = document.getElementById('membersGrid');
    if (!container) return;

    // Giữ nguyên vị trí bản ghi đầu tiên khi đổi kích thước màn hình.
    const responsivePageSize = membersPageSizeMedia.matches ? 12 : 48;
    if (pagination.itemsPerPage !== responsivePageSize) {
        const firstVisibleIndex = (pagination.currentPage - 1) * pagination.itemsPerPage;
        pagination.itemsPerPage = responsivePageSize;
        pagination.currentPage = Math.floor(firstVisibleIndex / responsivePageSize) + 1;
    }

    container.innerHTML = '';

    // Đảm bảo container hiển thị dạng Grid
    container.style.display = 'grid';
    // Mobile: luôn hiển thị hai thẻ mỗi hàng; desktop giữ bố cục tự co giãn.
    container.style.gridTemplateColumns = membersPageSizeMedia.matches
        ? 'repeat(2, minmax(0, 1fr))'
        : 'repeat(auto-fill, minmax(300px, 1fr))';
    container.style.gap = '12px'; // Giảm khoảng cách từ 24px xuống 12px

    const start = (pagination.currentPage - 1) * pagination.itemsPerPage;
    const end = start + pagination.itemsPerPage;
    const pageMembers = pagination.data.slice(start, end);

    if (pageMembers.length === 0) {
        const emptyState = document.createElement('p');
        emptyState.className = 'members-empty-state';
        emptyState.textContent = pagination.data.length === 0
            ? 'Không tìm thấy thành viên phù hợp. Hãy kiểm tra bộ lọc hoặc đặt lại tìm kiếm.'
            : 'Chưa có thông tin thành viên để hiển thị.';
        container.appendChild(emptyState);
        return;
    }

    // Lập chỉ mục quan hệ một lần cho toàn bộ dữ liệu, tránh quét allMembers
    // nhiều lần cho từng thẻ khi tải trang đầu (đặc biệt với gia phả lớn).
    const memberById = new Map();
    const spousesByPartnerId = new Map();
    const childrenByParentId = new Map();
    allMembers.forEach(member => {
        if (!member || typeof member !== 'object') return;
        memberById.set(String(member.id), member);

        if (member.pid) {
            const partnerId = String(member.pid);
            if (!spousesByPartnerId.has(partnerId)) spousesByPartnerId.set(partnerId, []);
            spousesByPartnerId.get(partnerId).push(member);
        }

        [member.fid, member.mid].forEach(parentId => {
            if (!parentId) return;
            const key = String(parentId);
            if (!childrenByParentId.has(key)) childrenByParentId.set(key, []);
            childrenByParentId.get(key).push(member);
        });
    });

    pageMembers.forEach(m => {
        const isDeceased = isMemberDeceased(m);

        // Logic Dâu/Rể (nếu có pid mà không có fid/mid)
        // Yêu cầu: Những người có generation < 5 thì không hiển thị chữ dâu, rể (Tránh bị lỗi ở Đời 1)
        const gen = parseInt(m.generation) || 0;
        const isInLaw = !!m.pid && !m.fid && !m.mid && gen >= 5;
        let inLawLabel = 'Dâu/Rể';
        if (isInLaw) {
            inLawLabel = (m.gender === 'Nam') ? 'Rể' : 'Dâu';
        }

        // Tìm thông tin cha mẹ
        const father = m.fid ? memberById.get(String(m.fid)) || null : null;
        const mother = m.mid ? memberById.get(String(m.mid)) || null : null;

        // Tìm tên vợ/chồng (Hỗ trợ đa thê - Hiển thị tất cả)
        const spouseList = [];
        if (m.pid) {
            const partner = memberById.get(String(m.pid));
            if (partner) spouseList.push(partner);
        }
        const others = spousesByPartnerId.get(String(m.id)) || [];
        others.forEach(other => {
            if (!spouseList.some(spouse => String(spouse.id) === String(other.id))) spouseList.push(other);
        });
        spouseList.sort((a, b) => (parseInt(a.order) || 0) - (parseInt(b.order) || 0));

        const memberNameButton = relatedMember =>
            `<button type="button" class="member-card-related-link" data-member-id="${escapeManagedUserText(relatedMember.id)}" title="Nhấn để đến thẻ thành viên">${escapeManagedUserText(window.getMemberCardDisplayName(relatedMember))}</button>`;
        const spouseNamesHtml = spouseList.map(memberNameButton).join(', ');
        const spouseLabel = m.gender === 'Nam' ? 'Vợ' : m.gender === 'Nữ' ? 'Chồng' : 'Vợ/Chồng';
        const children = childrenByParentId.get(String(m.id)) || [];
        const childrenIcon = children.length > 1 ? 'fa-users' : 'fa-child';
        const childNamesHtml = children.map(memberNameButton);

        // Tạo thẻ div thay vì chuỗi HTML để dễ gắn sự kiện onclick
        const card = document.createElement('div');
        card.className = `member-card ${m.gender === 'Nam' ? 'male' : 'female'} ${isDeceased ? 'deceased' : ''}`;
        card.dataset.memberId = String(m.id);
        card.id = `member-card-${m.id}`;
        
        // Branch display
        const branchMap = { '0': 'Tổ khảo', '1': 'Phái Nhất', '2': 'Phái Nhì', '3': 'Phái Ba', '4': 'Phái Bốn' };
        let branchDisplay = branchMap[m.branch] || (m.branch ? `Phái ${m.branch}` : 'Gốc');
        if (m.branch === 'Gốc') branchDisplay = 'Gốc';

        // --- BỔ SUNG LẠI LOGIC BỊ THIẾU ---
        const avatarColor = isDeceased ? '#5d4037' : (m.gender === 'Nam' ? '#3b82f6' : '#ec4899');
        const nameParts = String(m.full_name || '?').trim().split(/\s+/);
        const avatarLetter = nameParts[nameParts.length - 1].charAt(0).toUpperCase();
        
        // Logic hiển thị ảnh: Nếu có ảnh thì hiện ảnh, không thì hiện chữ cái
        let avatarContent;
        const imageUrl = String(m.image || '').trim();
        if (imageUrl) {
            // Nếu có ảnh: Hiển thị ảnh. Nếu lỗi tải ảnh -> Thay thế bằng chữ cái
            avatarContent = `<img src="${escapeManagedUserText(imageUrl)}" alt="${escapeManagedUserText(m.full_name || '')}" onerror="this.parentElement.innerText='${escapeManagedUserText(avatarLetter)}'">`;
        } else {
            // Không có ảnh: Hiển thị chữ cái
            avatarContent = avatarLetter;
        }

        card.innerHTML = `
            <div class="member-card-header">
                <div class="member-card-avatar" style="background-color: ${avatarColor};">
                    ${avatarContent}
                </div>
                <div class="member-card-info">
                    <div class="member-card-title-row">
                        <h4 class="member-card-name">
                            <a href="javascript:void(0)" class="jump-link" data-member-id="${escapeManagedUserText(m.id)}" onclick="handleMemberCardNameClick('${m.id}', event)" title="Nhấn để xem hồ sơ chi tiết">${escapeManagedUserText(window.getMemberCardDisplayName(m))}</a>
                        </h4>
                        <span class="member-card-id">${escapeManagedUserText(m.id)}</span>
                    </div>
                </div>
            </div>
            
            <div class="member-card-tags">
                <span class="tag tag-gen">Đời thứ ${escapeManagedUserText(m.generation || 'Chưa rõ')}</span>
                <span class="tag tag-branch">${escapeManagedUserText(branchDisplay)}</span>
                ${isInLaw ? `<span class="tag tag-inlaw"><i class="fas fa-ring"></i> ${inLawLabel}</span>` : ''}
            </div>

            <div class="member-card-body">
                ${father ? `<p><i class="fas fa-male" aria-hidden="true"></i><span><strong>Cha:</strong> ${memberNameButton(father)}</span></p>` : ''}
                ${mother ? `<p><i class="fas fa-female" aria-hidden="true"></i><span><strong>Mẹ:</strong> ${memberNameButton(mother)}</span></p>` : ''}
                ${spouseList.length ? `<p><i class="fas fa-ring icon-spouse" aria-hidden="true"></i><span><strong>${spouseLabel}:</strong> ${spouseNamesHtml}</span></p>` : ''}
                ${children.length ? `<p><i class="fas ${childrenIcon}" aria-hidden="true"></i><span><strong>Con (${children.length}):</strong> ${childNamesHtml.join(', ')}</span></p>` : ''}
                ${!father && !mother && !spouseList.length && !children.length ? '<p class="member-card-no-relations">Chưa ghi nhận quan hệ gia đình.</p>' : ''}
                <p><i class="fas fa-birthday-cake icon-birth"></i> <span>${escapeManagedUserText(m.birth_date || 'Không rõ')}</span></p>
                ${isDeceased ? `<p><i class="fas fa-star-of-life icon-death"></i> <span>Mất (âm lịch): ${escapeManagedUserText(m.death_date || 'Không rõ')}</span></p>` : ''}
                ${m.job ? `<p><i class="fas fa-briefcase icon-job"></i> <span>${escapeManagedUserText(m.job)}</span></p>` : ''}
            </div>
        `;

        card.querySelectorAll('.member-card-related-link').forEach(button => {
            button.addEventListener('click', event => {
                window.jumpToMemberCard(button.dataset.memberId, event);
            });
            button.addEventListener('dblclick', event => {
                event.preventDefault();
                event.stopPropagation();
                const relatedMember = allMembers.find(member =>
                    String(member.id) === button.dataset.memberId
                );
                if (!relatedMember) return;

                const branchCode = getInputBranch();
                const canEdit = isAdmin()
                    || (branchCode && String(relatedMember.branch) === String(branchCode));
                if (canEdit) {
                    openEditModal(relatedMember.id, event);
                } else {
                    openViewMemberModal(relatedMember.id);
                }
            });
        });

        // Bắt dblclick ở pha capture để không bị jumpToMemberCard()
        // trên liên kết tên chính chặn bởi stopPropagation().
        // Các liên kết vợ/chồng được xử lý riêng để mở đúng hồ sơ liên quan.
        card.style.cursor = 'pointer';
        card.title = 'Nhấp để làm nổi bật; nhấp đúp để mở thông tin thành viên';
        card.onclick = () => {
            scrollToAndHighlight(`member-card-${m.id}`);
        };
        card.addEventListener('dblclick', event => {
            const target = event.target instanceof Element ? event.target : null;
            const nameLink = target?.closest('.jump-link');

            // Nhấp đúp vào tên chính: hủy hành động nhấp đơn đang chờ,
            // không chạy jumpToMemberCard và mở form ngay.
            // Tên thành viên tự xử lý dblclick bằng handler trực tiếp trên <a>.
            if (nameLink) return;

            // Nhấp đúp vào liên kết cha/mẹ/vợ/chồng/con được xử lý riêng.
            if (target?.closest('.member-card-related-link')) return;

            const branchCode = getInputBranch();
            const canEdit = isAdmin()
                || (branchCode && String(m.branch) === String(branchCode));

            if (canEdit) openEditModal(m.id, event);
            else openViewMemberModal(m.id);
        }, true);
        
        container.appendChild(card);
    });

    renderPaginationControls(container);
}

function renderPaginationControls(container) {
    const totalPages = Math.ceil(pagination.data.length / pagination.itemsPerPage);
    if (totalPages <= 1) return;

    const controls = document.createElement('div');
    controls.className = 'pagination-controls';

    // Helper tạo nút
    const createBtn = (html, page, isActive = false, isDisabled = false) => {
        const btn = document.createElement('button');
        btn.className = `btn-control btn-pagination ${isActive ? 'active' : ''}`;
        btn.innerHTML = html;
        if (isDisabled) {
            btn.disabled = true;
            btn.style.opacity = '0.5';
            btn.style.cursor = 'default';
        } else {
            btn.onclick = () => changePage(page);
        }
        return btn;
    };

    // 1. Nút Trước
    controls.appendChild(createBtn('<i class="fas fa-chevron-left"></i>', pagination.currentPage - 1, false, pagination.currentPage === 1));

    // 2. Logic hiển thị số trang (1 ... 4 5 6 ... 10)
    const maxVisible = 5; // Số nút trang tối đa hiển thị liền kề
    let startPage, endPage;

    if (totalPages <= maxVisible) {
        startPage = 1;
        endPage = totalPages;
    } else {
        const maxPagesBefore = Math.floor(maxVisible / 2);
        const maxPagesAfter = Math.ceil(maxVisible / 2) - 1;
        if (pagination.currentPage <= maxPagesBefore + 1) {
            startPage = 1;
            endPage = maxVisible;
        } else if (pagination.currentPage + maxPagesAfter >= totalPages) {
            startPage = totalPages - maxVisible + 1;
            endPage = totalPages;
        } else {
            startPage = pagination.currentPage - maxPagesBefore;
            endPage = pagination.currentPage + maxPagesAfter;
        }
    }

    // Trang đầu + Dấu ...
    if (startPage > 1) {
        controls.appendChild(createBtn('1', 1));
        if (startPage > 2) controls.appendChild(document.createTextNode('...'));
    }

    // Các trang ở giữa
    for (let i = startPage; i <= endPage; i++) {
        controls.appendChild(createBtn(i, i, i === pagination.currentPage));
    }

    // Dấu ... + Trang cuối
    if (endPage < totalPages) {
        if (endPage < totalPages - 1) controls.appendChild(document.createTextNode('...'));
        controls.appendChild(createBtn(totalPages, totalPages));
    }

    // 3. Nút Sau
    controls.appendChild(createBtn('<i class="fas fa-chevron-right"></i>', pagination.currentPage + 1, false, pagination.currentPage === totalPages));

    container.appendChild(controls);
}

function changePage(page) {
    const totalPages = Math.ceil(pagination.data.length / pagination.itemsPerPage);
    if (page < 1 || page > totalPages) return;
    pagination.currentPage = page;
    renderPagination();
    const grid = document.getElementById('membersGrid');
    if (grid) {
        const y = grid.getBoundingClientRect().top + window.pageYOffset - 100;
        window.scrollTo({top: y, behavior: 'smooth'});
    }
}

// 5. Các hàm Modal (Tách riêng Thêm/Sửa và Import)

// Mở modal Thêm mới
function openAddModal() {
    const branchCode = getInputBranch();
    const isBranch = !!branchCode;

    // Bảo vệ: Chỉ Admin hoặc Trưởng phái mới được mở
    if (!isAdmin() && !isBranch) {
        alert('Bạn không có quyền thêm thành viên.');
        return;
    }
    currentEditingId = null; // Đặt lại trạng thái: đang thêm mới
    
    // 1. Render lại toàn bộ form sạch sẽ
    const modalContent = document.querySelector('#add-member-modal .modal-content');
    // SỬ DỤNG FORM THÊM RIÊNG BIỆT
    modalContent.innerHTML = renderAddMemberFormHTML();
    toggleMemberDeathDate();
    
    // Dọn dẹp form
    document.getElementById('m-name').value = '';
    document.getElementById('m-gender').value = 'Nam';
    document.getElementById('m-birth').value = '';
    document.getElementById('m-death').value = '';
    setupFamilyLunarMemberForm(null);
    if(document.getElementById('m-phone')) document.getElementById('m-phone').value = '';
    document.getElementById('m-biography').value = '';
    previewAvatarFile(null); // Reset ảnh preview
    compressedAvatarBlob = null; // Reset blob ảnh nén

    // --- BỔ SUNG: Nếu là Trưởng phái, tự động điền và khóa trường Phái ---
    if (isBranch) {
        const branchInput = document.getElementById('m-branch');
        if (branchInput) {
            branchInput.value = branchCode;
            branchInput.disabled = true;
        }
    }
    
    // Khởi tạo Smart Search
    setupSmartSearch('m-fid-search', 'm-fid', 'res-fid', m => m.gender === 'Nam');
    setupSmartSearch('m-mid-search', 'm-mid', 'res-mid', m => m.gender === 'Nữ');
    setupSmartSearch('m-pid-search', 'm-pid', 'res-pid', () => true);

    // Hiển thị modal trước để Leaflet đo đúng chiều rộng/chiều cao thực tế.
    document.getElementById('add-member-modal').style.display = 'flex';
    initMemberLocationEditor(null);
}

// Mở modal Sửa từ thao tác đúp hoặc nút Sửa của bảng dữ liệu.
window.openEditModal = function(memberId, event) {
    const isTableEditClick = event?.type === 'click'
        && event.isTrusted
        && event.target instanceof Element
        && event.target.closest('.member-data-table-action-edit');
    if (!event?.isTrusted || (event.type !== 'dblclick' && !isTableEditClick)) return;

    const branchCode = getInputBranch();
    const isBranch = !!branchCode;

    // Chặn ngay từ đầu nếu không phải admin và không phải trưởng phái
    if (!isAdmin() && !isBranch) {
        alert('Bạn không có quyền chỉnh sửa thông tin.');
        return;
    }

    const member = allMembers.find(m => m.id == memberId);
    if (!member) {
        console.error("Không tìm thấy thành viên với ID:", memberId);
        return;
    }

    // --- BỔ SUNG: Kiểm tra quyền sửa của Trưởng phái ---
    if (isBranch) {
        if (String(member.branch) !== String(branchCode)) {
            alert(`Bạn chỉ có quyền sửa thành viên thuộc Phái ${branchCode}.`);
            return;
        }
    }

    currentEditingId = memberId; // Đặt trạng thái: đang sửa
    
    // 1. Render lại form
    const modalContent = document.querySelector('#add-member-modal .modal-content');
    // SỬ DỤNG FORM SỬA RIÊNG BIỆT
    modalContent.innerHTML = renderEditMemberFormHTML();

    // Điền dữ liệu cơ bản
    document.getElementById('m-id').value = member.id;
    document.getElementById('m-name').value = member.full_name;
    document.getElementById('m-gender').value = member.gender;
    document.getElementById('m-birth').value = member.birth_date || '';
    document.getElementById('m-death').value = member.death_date || '';
    setupFamilyLunarMemberForm(member);
    // Điền dữ liệu các trường bổ sung
    
    // Hiển thị ảnh cũ nếu có
    previewAvatarFile(member.image || null);
    compressedAvatarBlob = null; // Reset blob ảnh nén

    document.getElementById('m-job').value = member.job || '';
    document.getElementById('m-phone').value = member.phone || '';
    document.getElementById('m-address').value = member.address || '';
    document.getElementById('m-biography').value = member.biography || '';

    // --- LOGIC MỚI: Tự động điền Phái nếu trống ---
    let branchToFill = member.branch || '';
    if (!branchToFill) {
        // Ưu tiên 1: Lấy phái của vợ/chồng
        if (member.pid) {
            const spouse = allMembers.find(m => String(m.id) === String(member.pid));
            if (spouse && spouse.branch) branchToFill = spouse.branch;
        }
        // Ưu tiên 2: Nếu vẫn trống, lấy phái của cha
        if (!branchToFill && member.fid) {
            const father = allMembers.find(m => String(m.id) === String(member.fid));
            if (father && father.branch) branchToFill = father.branch;
        }
    }
    document.getElementById('m-branch').value = branchToFill;
    document.getElementById('m-generation').value = member.generation || '';
    document.getElementById('m-order').value = member.order || '';
    
    // --- BỔ SUNG: Điền Ghi chú & Tình trạng ---
    document.getElementById('m-note').value = member.note || '';
    
    const isDead = isMemberDeceased(member);
    if (isDead) {
        const rb = document.querySelector('input[name="m-is-live"][value="0"]');
        if(rb) rb.checked = true;
    } else {
        const rb = document.querySelector('input[name="m-is-live"][value="1"]');
        if(rb) rb.checked = true;
    }
    toggleMemberDeathDate();

    // Helper điền smart select
    const fillSmart = (id, val) => {
        document.getElementById(id).value = val || '';
        const m = allMembers.find(x => String(x.id) === String(val));
        document.getElementById(id + '-search').value = m ? m.full_name : '';
    };
    const showLockedRelationship = (fieldId, memberId) => {
        if (!memberId) return;
        const searchInput = document.getElementById(`${fieldId}-search`);
        const wrapper = searchInput?.closest('.smart-select-wrapper');
        const hiddenInput = document.getElementById(fieldId);
        const results = wrapper?.querySelector('.smart-select-results');
        if (!wrapper || !searchInput || !hiddenInput || !results) return;

        const relatedMember = allMembers.find(item => String(item.id) === String(memberId));
        const display = document.createElement('div');
        display.className = 'member-relationship-readonly';
        display.tabIndex = 0;
        display.title = 'Nhấp đúp để sửa thông tin thành viên này';
        display.textContent = relatedMember
            ? relatedMember.full_name
            : `Đã có liên kết (mã ${memberId})`;
        searchInput.style.display = 'none';
        results.style.display = 'none';
        wrapper.insertBefore(display, searchInput);
        display.addEventListener('dblclick', event => {
            event.preventDefault();
            event.stopImmediatePropagation();
            window.openEditModal(memberId, event);
        });
        hiddenInput.value = String(memberId);
    };
    fillSmart('m-fid', member.fid);
    fillSmart('m-mid', member.mid);
    
    // --- LOGIC MỚI: Xử lý Đa thê (Tìm tất cả vợ/chồng) ---
    const spouseList = [];
    // 1. Người mà mình trỏ tới (pid của mình)
    if (member.pid) {
        const s = allMembers.find(x => String(x.id) === String(member.pid));
        if (s) spouseList.push(s);
    }
    // 2. Những người trỏ tới mình (pid của họ = id của mình)
    const others = allMembers.filter(p => String(p.pid) === String(member.id));
    others.forEach(o => {
        // Tránh trùng lặp
        if (!spouseList.some(s => String(s.id) === String(o.id))) spouseList.push(o);
    });
    // Sắp xếp theo thứ tự (order)
    spouseList.sort((a, b) => (parseInt(a.order) || 0) - (parseInt(b.order) || 0));

    // Điền người đầu tiên vào ô input chính
    if (spouseList.length > 0) {
        fillSmart('m-pid', spouseList[0].id);
    } else {
        fillSmart('m-pid', '');
    }
    const addSpouseButton = document.getElementById('btn-add-spouse-full');
    if (addSpouseButton) {
        // Nút chỉ nằm trong Modal sửa và luôn hiện với thành viên nam,
        // kể cả khi đã có một hoặc nhiều vợ.
        addSpouseButton.style.display = member.gender === 'Nam' ? 'flex' : 'none';
        addSpouseButton.onclick = () => openAddSpouseMemberModal(member.id);
    }

    // Hiển thị danh sách vợ/chồng thứ 2 trở đi (nếu có)
    const extraDiv = document.getElementById('extra-spouses-list');
    if (extraDiv) {
        if (spouseList.length > 1) {
            const extras = spouseList.slice(1);
            // Mỗi phối ngẫu bổ sung hiển thị thành một dòng riêng.
            // Dùng escapeManagedUserText để mã hóa an toàn tên thành viên.
            extraDiv.innerHTML = extras.map((spouse, index) => `
                <div class="extra-spouse-row" style="display:flex; align-items:center; justify-content:space-between; gap:12px; margin-top:8px; padding:9px 12px; border:1px solid var(--app-border, #334155); border-radius:8px; background:var(--app-surface-soft, rgba(148,163,184,.08));">
                    <span class="extra-spouse-label" style="color:var(--app-muted, #94a3b8); font-size:12px; font-weight:600; white-space:nowrap;">Vợ thứ ${index + 2}</span>
                    <a href="javascript:void(0)" class="extra-spouse-name extra-spouse-jump-link" data-member-id="${escapeManagedUserText(spouse.id)}" style="flex:1; min-width:0; color:var(--app-link, #8db8ff); font-weight:400; text-decoration:underline; text-underline-offset:3px; overflow-wrap:anywhere; cursor:pointer;">${escapeManagedUserText(spouse.full_name || 'Chưa rõ tên')}</a>
                    <span class="extra-spouse-id" style="color:var(--app-muted, #94a3b8); font-size:11px;">ID: ${escapeManagedUserText(spouse.id)}</span>
                </div>`).join('');
            extraDiv.querySelectorAll('.extra-spouse-jump-link').forEach(link => {
                link.addEventListener('click', event => {
                    window.jumpToMemberCard(link.dataset.memberId, event);
                });
            });
            extraDiv.style.display = 'block';
        } else {
            extraDiv.innerHTML = '';
            extraDiv.style.display = 'none';
        }
    }

    showLockedRelationship('m-fid', member.fid);
    showLockedRelationship('m-mid', member.mid);
    if (spouseList.length > 0) {
        showLockedRelationship('m-pid', spouseList[0].id);
    }

    setupSmartSearch('m-fid-search', 'm-fid', 'res-fid', m => m.gender === 'Nam');
    setupSmartSearch('m-mid-search', 'm-mid', 'res-mid', m => m.gender === 'Nữ');
    setupSmartSearch('m-pid-search', 'm-pid', 'res-pid', () => true);

    // --- BỔ SUNG: Khóa trường Phái nếu là Trưởng phái ---
    if (isBranch) {
        const branchInput = document.getElementById('m-branch');
        if (branchInput) {
            branchInput.disabled = true;
        }
    }

    // --- BỔ SUNG: Hiển thị danh sách con cái ---
    const childrenContainer = document.getElementById('children-list-container');
    if (childrenContainer) {
        const addChildButton = document.getElementById('btn-add-child');
        if (addChildButton) {
            addChildButton.onclick = () => openAddChildModal(member.id);
        }
        const children = allMembers.filter(c => String(c.fid) === String(memberId) || String(c.mid) === String(memberId))
                                   .sort((a, b) => (a.order || 99) - (b.order || 99)); // Sắp xếp theo thứ tự

        if (children.length > 0) {
            let childrenHtml = '<ul style="list-style: none; padding: 0; margin: 0;">';
            children.forEach(child => {
                const genderIcon = child.gender === 'Nam' ? '<i class="fas fa-male" style="color: #3b82f6; width: 20px; text-align: center;"></i>' : '<i class="fas fa-female" style="color: #ec4899; width: 20px; text-align: center;"></i>';
                childrenHtml += `<li style="padding: 8px 0; border-bottom: 1px solid #eee; display: flex; justify-content: space-between; align-items: center;">
                                    <div style="display: flex; align-items: center; gap: 8px;">
                                        ${genderIcon} 
                                        <a href="#" ondblclick="event.preventDefault(); event.stopPropagation(); closeModal(); openEditModal('${child.id}', event);" style="color: #374151; text-decoration: none; font-weight: 500;">
                                            ${child.full_name}
                                        </a> 
                                    </div>
                                    <span style="font-size: 0.85em; color: #9ca3af;">(Đời ${child.generation})</span>
                                 </li>`;
            });
            childrenHtml += '</ul>';
            childrenContainer.innerHTML = childrenHtml;
        }
    }

    // Hiển thị modal trước để Leaflet không khởi tạo trong vùng đang ẩn.
    document.getElementById('add-member-modal').style.display = 'flex';
    initMemberLocationEditor(member);
}

function openAddChildModal(parentId) {
    const parent = allMembers.find(member => String(member.id) === String(parentId));
    if (!parent) {
        showToast('Không tìm thấy thành viên để thêm con.', 'error');
        return;
    }

    openAddModal();
    const father = parent.gender === 'Nam' ? parent : null;
    const mother = parent.gender === 'Nữ' ? parent : null;
    const spouseCandidates = allMembers.filter(member =>
        String(member.id) !== String(parent.id) &&
        (String(member.pid) === String(parent.id) || String(parent.pid) === String(member.id)) &&
        member.gender !== parent.gender
    );
    const spouse = spouseCandidates.length === 1 ? spouseCandidates[0] : null;
    const childFather = father || (spouse?.gender === 'Nam' ? spouse : null);
    const childMother = mother || (spouse?.gender === 'Nữ' ? spouse : null);

    const setParent = (field, member) => {
        if (!member) return;
        const input = document.getElementById(`m-${field}`);
        const search = document.getElementById(`m-${field}-search`);
        if (input) input.value = member.id;
        if (search) search.value = member.full_name;
    };
    setParent('fid', childFather);
    setParent('mid', childMother);

    const generationInput = document.getElementById('m-generation');
    const parentGeneration = Number.parseInt(parent.generation, 10);
    if (generationInput && Number.isFinite(parentGeneration)) {
        generationInput.value = String(parentGeneration + 1);
    }

    const branchInput = document.getElementById('m-branch');
    if (branchInput && !branchInput.disabled) {
        branchInput.value = parent.branch || spouse?.branch || '';
    }

    const siblings = allMembers.filter(member =>
        String(member.fid) === String(parent.id) || String(member.mid) === String(parent.id)
    );
    const nextOrder = siblings.reduce((maxOrder, member) =>
        Math.max(maxOrder, Number.parseInt(member.order, 10) || 0), 0
    ) + 1;
    const orderInput = document.getElementById('m-order');
    if (orderInput) orderInput.value = String(nextOrder);

    const title = document.getElementById('modal-title');
    if (title) title.textContent = `Thêm con của ${parent.full_name}`;
}

function openAddSpouseMemberModal(memberId) {
    const husband = allMembers.find(member => String(member.id) === String(memberId));
    if (!husband || husband.gender !== 'Nam') {
        showToast('Chỉ có thể thêm vợ cho thành viên nam.', 'error');
        return;
    }

    // Cho phép thêm nhiều vợ; xác định thứ tự tiếp theo mà không ghi đè các PID hiện có.
    const existingWives = allMembers.filter(member =>
        member.gender === 'Nữ' &&
        (String(member.pid) === String(husband.id) || String(husband.pid) === String(member.id))
    );
    const nextOrder = existingWives.reduce((maxOrder, wife) =>
        Math.max(maxOrder, Number.parseInt(wife.order, 10) || 0), 0
    ) + 1;

    if (!isAdmin()) {
        const branchCode = getInputBranch();
        if (!branchCode || String(husband.branch) !== String(branchCode)) {
            showToast('Bạn không có quyền thêm vợ cho thành viên thuộc phái này.', 'error');
            return;
        }
    }

    openAddModal();
    document.getElementById('m-gender').value = 'Nữ';
    document.getElementById('m-pid').value = husband.id;
    document.getElementById('m-pid-search').value = husband.full_name;
    document.getElementById('m-generation').value = husband.generation || 1;
    document.getElementById('m-branch').value = husband.branch || getInputBranch() || '';
    document.getElementById('m-order').value = String(nextOrder);

    const title = document.getElementById('modal-title');
    if (title) title.textContent = `Thêm vợ của ${husband.full_name}`;
}

// --- HÀM MỚI: Xem chi tiết thành viên (Read-only) ---
function openViewMemberModal(memberId) {
    const member = allMembers.find(m => m.id == memberId);
    if (!member) return;

    // Tạo modal nếu chưa có
    if (!document.getElementById('view-member-modal')) {
        let modalHtml = `
        <div id="view-member-modal" class="modal" style="display: none; position: fixed; z-index: 1000; left: 0; top: 0; width: 100%; height: 100%; overflow: auto; background-color: rgba(0,0,0,0.5); align-items: center; justify-content: center;">
            <div class="modal-content" style="background-color: #fff; padding: 0; border: none; width: 90%; max-width: 500px; border-radius: 16px; box-shadow: 0 10px 25px rgba(0,0,0,0.2); overflow: hidden;">
                <div class="modal-header" style="background: linear-gradient(135deg, #f97316, #fbbf24); padding: 20px; display: flex; justify-content: space-between; align-items: center; color: white;">
                    <h2 style="margin: 0; font-size: 20px; color: white;">Thông tin thành viên</h2>
                    <button onclick="document.getElementById('view-member-modal').style.display='none'" style="background: none; border: none; font-size: 24px; cursor: pointer; color: white; opacity: 0.8;">&times;</button>
                </div>
                <div class="modal-body" id="view-member-body" style="padding: 30px;">
                    <!-- Content will be injected here -->
                </div>
                <div class="modal-footer" style="padding: 15px 30px; background: #f9fafb; border-top: 1px solid #e5e7eb; text-align: right;">
                    <button onclick="document.getElementById('view-member-modal').style.display='none'" style="padding: 8px 20px; background: #e5e7eb; color: #374151; border: none; border-radius: 8px; font-weight: 600; cursor: pointer;">Đóng</button>
                </div>
            </div>
        </div>`;
        modalHtml = modalHtml.replace('</div>`;', `</div>
        <style>
          #advanced-search-modal .advanced-search-content { box-sizing: border-box; }
          #advanced-search-modal .advanced-search-actions > button { min-height: 48px; }
          @media (max-width: 600px) {
            #advanced-search-modal .advanced-search-content { width: calc(100% - 20px) !important; max-height: calc(100dvh - 24px) !important; margin: 12px auto !important; padding: 16px !important; }
            #advanced-search-modal .advanced-search-actions { display: grid !important; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 8px !important; }
            #advanced-search-modal .advanced-search-actions > button { width: 100%; min-width: 0; margin: 0 !important; padding: 10px 8px !important; white-space: normal; }
            #advanced-search-modal .advanced-search-actions > button:last-child { grid-column: 1 / -1; }
          }
        </style>`);
    document.body.insertAdjacentHTML('beforeend', modalHtml);
    }

    const body = document.getElementById('view-member-body');
    
    // Format dữ liệu
    const genderIcon = member.gender === 'Nam' ? '<i class="fas fa-mars" style="color:#3b82f6"></i>' : '<i class="fas fa-venus" style="color:#ec4899"></i>';
    
    // Logic xác định sinh tử
    const isDeceased = isMemberDeceased(member);

    const status = isDeceased 
        ? '<span style="color:#6b7280; background:#f3f4f6; padding:2px 8px; border-radius:10px; font-size:12px;">Đã mất</span>' 
        : '<span style="color:#16a34a; background:#dcfce7; padding:2px 8px; border-radius:10px; font-size:12px;">Còn sống</span>';

    // Tìm cha mẹ vợ chồng
    const father = allMembers.find(m => String(m.id) === String(member.fid));
    const mother = allMembers.find(m => String(m.id) === String(member.mid));
    
    // Tìm vợ/chồng (hỗ trợ đa thê)
    const spouseList = [];
    if (member.pid) {
        const s = allMembers.find(x => String(x.id) === String(member.pid));
        if (s) spouseList.push(s);
    }
    const others = allMembers.filter(p => String(p.pid) === String(member.id));
    others.forEach(o => {
        if (!spouseList.some(s => String(s.id) === String(o.id))) spouseList.push(o);
    });
    const spouseNames = spouseList.length > 0 ? spouseList.map(s => s.full_name).join(', ') : '---';

    // Ảnh đại diện
    const avatarSrc = member.image || (member.gender === 'Nam' ? 'https://cdn-icons-png.flaticon.com/512/4128/4128176.png' : 'https://cdn-icons-png.flaticon.com/512/4128/4128349.png');

    body.innerHTML = `
        <div style="text-align: center; margin-bottom: 20px;">
            <img src="${avatarSrc}" style="width: 100px; height: 100px; border-radius: 50%; object-fit: cover; border: 4px solid #fff; box-shadow: 0 4px 10px rgba(0,0,0,0.1);" onerror="this.src='https://via.placeholder.com/100'">
            <h3 style="margin: 10px 0 5px; font-size: 22px; color: #1f2937;">${member.full_name}</h3>
            <div style="font-size: 14px; color: #6b7280;">${genderIcon} ${member.gender} • Đời thứ ${member.generation} • ${status}</div>
        </div>
        
        <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 15px; font-size: 14px;">
            <div style="grid-column: 1 / -1; border-bottom: 1px solid #e5e7eb; padding-bottom: 5px; margin-bottom: 5px; font-weight: 600; color: #f97316;">Thông tin cá nhân</div>
            
            <div><span style="color:#6b7280;">Ngày sinh:</span><br><strong>${member.birth_date || '---'}</strong></div>
            <div><span style="color:#6b7280;">Ngày mất âm lịch:</span><br><strong>${member.death_date || '---'}</strong></div>
            <div><span style="color:#6b7280;">Nghề nghiệp:</span><br><strong>${member.job || '---'}</strong></div>
            <div><span style="color:#6b7280;">Điện thoại:</span><br><strong>${member.phone || '---'}</strong></div>
            <div style="grid-column: 1 / -1;"><span style="color:#6b7280;">Địa chỉ:</span><br><strong>${member.address || '---'}</strong></div>

            <div style="grid-column: 1 / -1; border-bottom: 1px solid #e5e7eb; padding-bottom: 5px; margin-bottom: 5px; margin-top: 10px; font-weight: 600; color: #f97316;">Quan hệ gia đình</div>
            
            <div><span style="color:#6b7280;">Cha:</span><br><strong>${father ? `<a href="javascript:void(0)" class="jump-link" onclick="jumpToMemberCard('${father.id}', event)">${escapeManagedUserText(father.full_name)}</a>` : '---'}</strong></div>
            <div><span style="color:#6b7280;">Mẹ:</span><br><strong>${mother ? `<a href="javascript:void(0)" class="jump-link" onclick="jumpToMemberCard('${mother.id}', event)">${escapeManagedUserText(mother.full_name)}</a>` : '---'}</strong></div>
            <div style="grid-column: 1 / -1;"><span style="color:#6b7280;">Vợ/Chồng:</span><br><strong>${spouseList.length > 0 ? spouseList.map(s => `<a href="javascript:void(0)" class="jump-link" onclick="jumpToMemberCard('${s.id}', event)">${escapeManagedUserText(s.full_name)}</a>`).join(', ') : '---'}</strong></div>
        </div>

        ${member.biography ? `
        <div class="member-biography" style="margin-top: 15px; background: #f0fdf4; padding: 12px; border-radius: 8px; font-size: 13px; color: #166534; white-space: pre-wrap;">
            <strong><i class="fas fa-book-open"></i> Hồ sơ - Tiểu sử:</strong><br>${escapeManagedUserText(member.biography)}
        </div>` : ''}
        ${member.note ? `
        <div class="member-note" style="margin-top: 15px; background: #fff7ed; padding: 10px; border-radius: 8px; font-size: 13px; color: #9a3412;">
            <strong><i class="fas fa-sticky-note"></i> Ghi chú:</strong> ${member.note}
        </div>` : ''}
    `;

    document.getElementById('view-member-modal').style.display = 'flex';
}

// Đóng tất cả modal
function closeModal() {
    const addModal = document.getElementById('add-member-modal');
    
    if (addModal) addModal.style.display = 'none';
    
    // Reset trạng thái sửa về null
    currentEditingId = null;
    bookEditingMemberId = null;
}

function updateSmartSelectOptions() {
    // Hàm này sẽ được gọi khi allMembers thay đổi để cập nhật lại dữ liệu cho các smart select
    // Hiện tại, logic lọc đã nằm trong event listener của searchInput, nên không cần làm gì nhiều ở đây.
    // Tuy nhiên, nếu có các trường hợp cần cập nhật lại danh sách hiển thị mà không cần gõ,
    // thì logic sẽ được thêm vào đây.
    // Ví dụ: khi chọn Cha, danh sách Mẹ sẽ tự động lọc lại mà không cần gõ lại.
    // Điều này đã được xử lý trong event listener của searchInput cho m-mid.
}

// --- HÀM MỚI: Form Thêm Thành Viên (Riêng biệt) ---

let memberLocationMap = null;
let memberLocationMarker = null;
let memberLocationMapEventsBound = false;

function setMemberLocationCoordinates(latitude, longitude, moveMap = true) {
    const latInput = document.getElementById('m-latitude');
    const lngInput = document.getElementById('m-longitude');
    const status = document.getElementById('m-location-status');
    if (!latInput || !lngInput) return;
    const hasCoordinates = Number.isFinite(Number(latitude)) && Number.isFinite(Number(longitude))
        && String(latitude).trim() !== '' && String(longitude).trim() !== '';
    if (!hasCoordinates) {
        latInput.value = '';
        lngInput.value = '';
        if (memberLocationMarker && memberLocationMap) {
            memberLocationMap.removeLayer(memberLocationMarker);
            memberLocationMarker = null;
        }
        if (status) status.textContent = 'Chưa có tọa độ';
        return;
    }
    const lat = Number(latitude), lng = Number(longitude);
    if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return;
    latInput.value = lat.toFixed(7);
    lngInput.value = lng.toFixed(7);
    if (status) status.textContent = 'Đã có tọa độ';
    if (window.L && memberLocationMap) {
        if (!memberLocationMarker) {
            memberLocationMarker = L.marker([lat, lng], { draggable: true }).addTo(memberLocationMap);
            memberLocationMarker.on('dragend', () => {
                const point = memberLocationMarker.getLatLng();
                setMemberLocationCoordinates(point.lat, point.lng, false);
            });
        } else {
            memberLocationMarker.setLatLng([lat, lng]);
        }
        if (moveMap) memberLocationMap.setView([lat, lng], Math.max(memberLocationMap.getZoom(), 15));
    }
}

function initMemberLocationEditor(member = null) {
    const mapElement = document.getElementById('m-location-map');
    if (!mapElement) return;
    const lat = member?.latitude;
    const lng = member?.longitude;
    const province = document.getElementById('m-gps-province');
    const ward = document.getElementById('m-gps-ward');
    const hamlet = document.getElementById('m-gps-hamlet');
    const exact = document.getElementById('m-gps-exact');
    if (province) province.value = member?.gps_province || '';
    if (ward) ward.value = member?.gps_ward || '';
    if (hamlet) hamlet.value = member?.gps_hamlet || '';
    if (exact) exact.checked = (member?.gps_precision || 'exact') === 'exact';
    if (document.getElementById('m-latitude')) document.getElementById('m-latitude').value = '';
    if (document.getElementById('m-longitude')) document.getElementById('m-longitude').value = '';

    if (window.L && !memberLocationMap) {
        memberLocationMap = L.map(mapElement, { scrollWheelZoom: false }).setView([16, 106], 5);
        L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
            maxZoom: 19,
            attribution: '&copy; OpenStreetMap'
        }).addTo(memberLocationMap);
        memberLocationMap.on('click', event => setMemberLocationCoordinates(event.latlng.lat, event.latlng.lng));
    } else if (memberLocationMap && memberLocationMap.getContainer() !== mapElement) {
        memberLocationMap.remove();
        memberLocationMap = L.map(mapElement, { scrollWheelZoom: false }).setView([16, 106], 5);
        L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
            maxZoom: 19, attribution: '&copy; OpenStreetMap'
        }).addTo(memberLocationMap);
        memberLocationMarker = null;
        memberLocationMap.on('click', event => setMemberLocationCoordinates(event.latlng.lat, event.latlng.lng));
    }
    if (memberLocationMap) {
        // Modal dùng flex + vùng cuộn; đợi layout hoàn tất rồi mới đo kích thước bản đồ.
        const refreshMemberLocationMap = () => {
            if (!memberLocationMap || memberLocationMap.getContainer() !== mapElement) return;
            memberLocationMap.invalidateSize({ pan: false });
        };
        requestAnimationFrame(() => {
            refreshMemberLocationMap();
            setTimeout(refreshMemberLocationMap, 180);
            setTimeout(refreshMemberLocationMap, 450);
        });
        if (Number.isFinite(Number(lat)) && Number.isFinite(Number(lng))) {
            setMemberLocationCoordinates(lat, lng);
        } else {
            setMemberLocationCoordinates('', '');
        }
    } else if (Number.isFinite(Number(lat)) && Number.isFinite(Number(lng))) {
        document.getElementById('m-latitude').value = lat;
        document.getElementById('m-longitude').value = lng;
        const status = document.getElementById('m-location-status');
        if (status) status.textContent = 'Đã có tọa độ';
    }

    document.getElementById('m-location-current')?.addEventListener('click', () => {
        if (!navigator.geolocation) {
            showToast('Thiết bị hoặc trình duyệt không hỗ trợ định vị GPS.', 'error');
            return;
        }
        const button = document.getElementById('m-location-current');
        if (button) { button.disabled = true; button.dataset.originalText = button.innerHTML; button.textContent = 'Đang xác định vị trí...'; }
        navigator.geolocation.getCurrentPosition(position => {
            setMemberLocationCoordinates(position.coords.latitude, position.coords.longitude);
            if (button) { button.disabled = false; button.innerHTML = button.dataset.originalText || 'Lấy vị trí thiết bị'; }
        }, error => {
            const message = error.code === 1 ? 'Bạn chưa cấp quyền truy cập vị trí.' :
                error.code === 2 ? 'Không xác định được vị trí thiết bị.' : 'Đã hết thời gian chờ lấy vị trí.';
            showToast(message, 'error');
            if (button) { button.disabled = false; button.innerHTML = button.dataset.originalText || 'Lấy vị trí thiết bị'; }
        }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 });
    });
    document.getElementById('m-location-clear')?.addEventListener('click', () => {
        setMemberLocationCoordinates('', '');
        if (province) province.value = '';
        if (ward) ward.value = '';
        if (hamlet) hamlet.value = '';
        if (exact) exact.checked = true;
    });
    ['m-latitude','m-longitude'].forEach(id => {
        document.getElementById(id)?.addEventListener('change', () => {
            const a = document.getElementById('m-latitude').value;
            const b = document.getElementById('m-longitude').value;
            if (!a && !b) { setMemberLocationCoordinates('', ''); return; }
            if (!a || !b) return;
            setMemberLocationCoordinates(a, b);
        });
    });
}

function renderAddMemberFormHTML() {
    return `
    <div class="modal-header">
        <h2 id="modal-title">Thêm thành viên mới</h2>
        <button class="close-btn" onclick="closeModal()">&times;</button>
    </div>
    <div class="modal-body">
        <form id="member-form" onsubmit="event.preventDefault(); saveMember(event.submitter?.dataset?.afterSave || 'close');">
            <div class="manual-entry-note" role="note" style="display:flex;gap:10px;align-items:flex-start;margin:0 0 16px;padding:12px 14px;border:1px solid rgba(56,189,248,.28);border-radius:12px;background:rgba(56,189,248,.08);color:var(--app-text,#dbeafe);font-size:13px;line-height:1.55;">
                <i class="fas fa-user-plus" aria-hidden="true" style="color:#38bdf8;margin-top:2px;"></i>
                <span><strong>Nhập thủ công — không cần GEDCOM.</strong> Mã thành viên được cấp tự động. Có thể nhập cha, mẹ, vợ/chồng để nối quan hệ; nếu chưa rõ, hãy để trống. Dùng <strong>Thêm và Tiếp</strong> để nhập lần lượt nhiều người trong cùng một gia đình.</span>
            </div>
            <!-- Ảnh đại diện -->
            <div class="avatar-upload-box">
                <label for="m-avatar" class="avatar-preview" title="Chọn ảnh đại diện">
                    <img id="avatar-preview-img" src="" style="display:none;">
                    <i id="avatar-placeholder-icon" class="fas fa-camera" style="font-size: 32px; color: #9ca3af;"></i>
                </label>
                <input type="file" id="m-avatar" accept="image/*" style="display: none;" onchange="handleAvatarSelect(this)">
            </div>


            <!-- Hàng 1: Họ tên + Giới tính -->
            <div class="form-row-compact">
                <div class="form-group" style="flex: 2;">
                    <label for="m-name">Họ và tên <span style="color:red">*</span></label>
                    <input type="text" id="m-name" placeholder="Nhập họ tên đầy đủ" required>
                </div>
                <div class="form-group" style="flex: 1;">
                    <label for="m-gender">Giới tính</label>
                    <select id="m-gender">
                        <option value="Nam">Nam</option>
                        <option value="Nữ">Nữ</option>
                    </select>
                </div>
            </div>

            <!-- Hàng 2 (MỚI): Cha + Mẹ (Smart Select) -->
            <div class="form-row-compact">
                <div class="form-group">
                    <label for="m-fid">Cha</label>
                    <div class="smart-select-wrapper">
                        <input type="text" id="m-fid-search" placeholder="Tìm tên cha..." autocomplete="off">
                        <input type="hidden" id="m-fid">
                        <div class="smart-select-results" id="res-fid"></div>
                    </div>
                </div>
                <div class="form-group">
                    <label for="m-mid">Mẹ</label>
                    <div class="smart-select-wrapper">
                        <input type="text" id="m-mid-search" placeholder="Tìm tên mẹ..." autocomplete="off">
                        <input type="hidden" id="m-mid">
                        <div class="smart-select-results" id="res-mid"></div>
                    </div>
                </div>
            </div>
            <small style="display:block; margin:-12px 0 16px; color:var(--app-muted, #64748b); font-size:12px; line-height:1.5;">Chọn người thân từ danh sách để liên kết gia phả. Nếu chưa rõ quan hệ, có thể để trống và xác nhận khi lưu.</small>

            <!-- Hàng 3: Vợ/Chồng (Smart Select) -->
            <div class="form-group">
                <label for="m-pid">Vợ / Chồng</label>
                <div class="smart-select-wrapper">
                    <input type="text" id="m-pid-search" placeholder="Nhập tên vợ/chồng, sau đó nhấn nút Thêm vợ/chồng" autocomplete="off">
                    <input type="hidden" id="m-pid">
                    <div class="smart-select-results" id="res-pid"></div>
                </div>
                <!-- Khu vực hiển thị vợ/chồng thêm (cho trường hợp đa thê) -->
                <div id="extra-spouses-list" style="display:none;"></div>
            </div>

            <!-- Hàng 2: Đời + Phái + Thứ tự -->
            <div class="form-row-compact member-generation-branch-order-row">
                <div class="form-group">
                    <label for="m-generation">Đời thứ</label>
                    <input type="number" id="m-generation" min="1" placeholder="Tự động">
                </div>
                <div class="form-group">
                    <label for="m-branch">Phái</label>
                    <input type="text" id="m-branch" placeholder="VD: Phái Nhất">
                </div>
                <div class="form-group">
                    <label for="m-order">Thứ tự</label>
                    <input type="number" id="m-order" min="1" placeholder="1">
                </div>
            </div>

            <!-- Hàng Tình trạng (Đã chuyển xuống dưới) -->
            <div class="form-group">
                <label>Tình trạng</label>
                <div class="status-toggle-group">
                    <input type="radio" id="status-alive" name="m-is-live" value="1" checked class="hidden-radio" style="display:none !important;" onchange="toggleMemberDeathDate()">
                    <label for="status-alive" class="status-option option-alive">
                        <i class="fas fa-heartbeat"></i> Còn sống
                    </label>

                    <input type="radio" id="status-deceased" name="m-is-live" value="0" class="hidden-radio" style="display:none !important;" onchange="toggleMemberDeathDate()">
                    <label for="status-deceased" class="status-option option-deceased">
                        <i class="fas fa-praying-hands"></i> Đã mất
                    </label>
                </div>
            </div>

            <!-- Hàng 3: Ngày sinh + Ngày mất -->
            <div class="family-lunar-member-dates form-row-compact" id="m-birth-death-row">
                <div class="form-group">
                    <label>Ngày sinh</label>
                    <input type="hidden" id="m-birth">
                    <select id="m-birth-calendar" aria-label="Kiểu lịch ngày sinh"><option value="solar">Dương lịch</option><option value="lunar">Âm lịch</option></select>
                    <div class="family-lunar-date-fields"><input id="m-birth-day" inputmode="numeric" maxlength="2" placeholder="Ngày"><input id="m-birth-month" inputmode="numeric" maxlength="2" placeholder="Tháng"><input id="m-birth-year" inputmode="numeric" maxlength="4" placeholder="Năm"></div>
                    <label class="family-lunar-leap"><input type="checkbox" id="m-birth-leap"> Tháng nhuận</label>
                    <small id="m-birth-preview" class="family-lunar-preview">Có thể chỉ nhập năm nếu không rõ ngày tháng.</small>
                </div>
                <div class="form-group" id="m-death-date-group">
                    <label>Ngày mất</label>
                    <input type="hidden" id="m-death">
                    <select id="m-death-calendar" aria-label="Kiểu lịch ngày mất"><option value="lunar">Âm lịch</option><option value="solar">Dương lịch</option></select>
                    <div class="family-lunar-date-fields"><input id="m-death-day" inputmode="numeric" maxlength="2" placeholder="Ngày"><input id="m-death-month" inputmode="numeric" maxlength="2" placeholder="Tháng"><input id="m-death-year" inputmode="numeric" maxlength="4" placeholder="Năm"></div>
                    <label class="family-lunar-leap"><input type="checkbox" id="m-death-leap"> Tháng nhuận</label>
                    <small id="m-death-preview" class="family-lunar-preview">Ngày giỗ có thể chỉnh riêng bên dưới.</small>
                </div>
            </div>
            <div class="family-lunar-anniversary form-group">
                <label for="m-anniv-day">Ngày giỗ hằng năm (âm lịch)</label>
                <div class="family-lunar-date-fields family-lunar-anniv-fields"><input id="m-anniv-day" inputmode="numeric" maxlength="2" placeholder="Ngày"><input id="m-anniv-month" inputmode="numeric" maxlength="2" placeholder="Tháng"><label class="family-lunar-leap"><input type="checkbox" id="m-anniv-leap"> Tháng nhuận</label></div>
                <small class="family-lunar-preview">Mặc định theo ngày mất âm lịch; có thể sửa nếu ngày giỗ theo lệ gia đình khác.</small>
            </div>

            <!-- Hàng 6: Thông tin khác -->
            <div class="form-row-compact">
                <div class="form-group">
                    <label for="m-job">Nghề nghiệp</label>
                    <input type="text" id="m-job" placeholder="Công việc">
                </div>
                <div class="form-group">
                    <label for="m-phone">Điện thoại</label>
                    <input type="text" id="m-phone" placeholder="Số điện thoại">
                </div>
            </div>
            <div class="form-group">
                <label for="m-address">Địa chỉ</label>
                <input type="text" id="m-address" placeholder="Nơi ở hiện tại">
            </div>
<div class="form-group">
                <label for="m-biography">Hồ sơ - Tiểu sử</label>
                <textarea id="m-biography" placeholder="Tiểu sử, nơi sinh sống, quá trình công tác, đóng góp và kỷ niệm đáng nhớ..." rows="2"></textarea>
            </div>

            <div class="form-group">
                <label for="m-note">Ghi chú</label>
                <textarea id="m-note" placeholder="Ghi chú thêm về thành viên..." rows="2"></textarea>
            </div>

            <!-- Danh sách con cái (Mới) -->
            <div class="form-group" style="margin-top: 15px; padding-top: 15px; border-top: 1px dashed #e5e7eb;">
                <label>Danh sách con cái</label>
                <div id="children-list-container" style="background: #f9fafb; padding: 12px; border-radius: 8px; font-size: 14px; color: #4b5563; max-height: 200px; overflow-y: auto; border: 1px solid #f3f4f6;">
                    <em>Chưa có thông tin con cái.</em>
                </div>
            </div>
        

            <!-- Định vị thành viên: tọa độ khai báo thủ công/GPS, không suy đoán từ địa chỉ -->
            <section class="member-location-editor" aria-labelledby="m-location-title">
                <div class="member-location-heading">
                    <strong id="m-location-title"><i class="fas fa-map-marker-alt"></i> Định vị thành viên</strong>
                    <span id="m-location-status">Chưa có tọa độ</span>
                </div>
                <div class="form-row-compact member-location-coordinates">
                    <div class="form-group">
                        <label for="m-latitude">Vĩ độ</label>
                        <input type="number" id="m-latitude" step="any" min="-90" max="90" placeholder="Chưa nhập">
                    </div>
                    <div class="form-group">
                        <label for="m-longitude">Kinh độ</label>
                        <input type="number" id="m-longitude" step="any" min="-180" max="180" placeholder="Chưa nhập">
                    </div>
                </div>
                <div class="form-row-compact member-location-coordinates">
                    <div class="form-group">
                        <label for="m-gps-province">Tỉnh / Thành phố</label>
                        <input type="text" id="m-gps-province" maxlength="120" placeholder="Không bắt buộc">
                    </div>
                    <div class="form-group">
                        <label for="m-gps-ward">Xã / Phường</label>
                        <input type="text" id="m-gps-ward" maxlength="120" placeholder="Không bắt buộc">
                    </div>
                </div>
                <div class="form-group">
                    <label for="m-gps-hamlet">Thôn / Xóm</label>
                    <input type="text" id="m-gps-hamlet" maxlength="180" placeholder="Không bắt buộc">
                </div>
                <div class="member-location-actions">
                    <button type="button" class="btn-control" id="m-location-current"><i class="fas fa-location-crosshairs"></i> Lấy vị trí thiết bị</button>
                    <button type="button" class="btn-control" id="m-location-clear"><i class="fas fa-eraser"></i> Xóa tọa độ</button>
                </div>
                <div id="m-location-map" role="application" aria-label="Bản đồ chọn vị trí thành viên"></div>
                <small class="member-location-help">Chạm hoặc nhấp lên bản đồ để đặt ghim. Có thể kéo ghim để điều chỉnh. Địa chỉ không tự chuyển thành tọa độ.</small>
                <label class="member-location-precision"><input type="checkbox" id="m-gps-exact" checked> Vị trí chính xác (tọa độ tại địa điểm)</label>
            </section>
        </form>
    </div>
    <div class="modal-footer form-actions">
        <!-- Form Thêm không có nút Xóa -->
        <button type="button" class="btn-cancel" onclick="closeModal()">Hủy</button>
        <button type="submit" form="member-form" class="btn-save" data-after-save="close">Thêm và Thoát</button>
        <button type="submit" form="member-form" class="btn-save" data-after-save="continue">Thêm và Tiếp</button>
    </div>
    `;
}

// --- HÀM MỚI: Form Sửa Thành Viên (Riêng biệt) ---
function renderEditMemberFormHTML() {
    return `
    <div class="modal-header">
        <h2 id="modal-title">Sửa thông tin thành viên</h2>
        <button class="close-btn" onclick="closeModal()">&times;</button>
    </div>
    <div class="modal-body">
        <form id="member-form" onsubmit="return false;">
            <!-- Ảnh đại diện -->
            <div class="avatar-upload-box">
                <label for="m-avatar" class="avatar-preview" title="Chọn ảnh đại diện">
                    <img id="avatar-preview-img" src="" style="display:none;">
                    <i id="avatar-placeholder-icon" class="fas fa-camera" style="font-size: 32px; color: #9ca3af;"></i>
                </label>
                <input type="file" id="m-avatar" accept="image/*" style="display: none;" onchange="handleAvatarSelect(this)">
            </div>
            <div class="form-group" style="text-align: center; margin-top: -10px; margin-bottom: 20px;">
                <label style="display:inline-flex; align-items:center; gap: 6px; cursor:pointer; font-size:13px; color:#dc2626; font-weight:500;">
                    <input type="checkbox" id="m-remove-avatar" onchange="toggleAvatarRemovalPreview(this)">
                    Xóa ảnh
                </label>
            </div>

            <!-- Hàng 1: Họ tên + Giới tính + ID -->
            <div class="form-row-compact member-primary-info-row">
                <div class="form-group member-name-field">
                    <label for="m-name">Họ và tên <span style="color:red">*</span></label>
                    <input type="text" id="m-name" placeholder="Nhập họ tên đầy đủ" required>
                </div>
                <div class="form-group member-gender-field">
                    <label for="m-gender">Giới tính</label>
                    <select id="m-gender">
                        <option value="Nam">Nam</option>
                        <option value="Nữ">Nữ</option>
                    </select>
                </div>
                <div class="form-group member-id-field">
                    <label for="m-id">ID</label>
                    <input type="text" id="m-id" readonly>
                </div>
            </div>

            <!-- Hàng 2 (MỚI): Cha + Mẹ (Smart Select) -->
            <div class="form-row-compact">
                <div class="form-group">
                    <label for="m-fid">Cha</label>
                    <div class="smart-select-wrapper">
                        <input type="text" id="m-fid-search" placeholder="Tìm tên cha..." autocomplete="off">
                        <input type="hidden" id="m-fid">
                        <div class="smart-select-results" id="res-fid"></div>
                    </div>
                </div>
                <div class="form-group">
                    <label for="m-mid">Mẹ</label>
                    <div class="smart-select-wrapper">
                        <input type="text" id="m-mid-search" placeholder="Tìm tên mẹ..." autocomplete="off">
                        <input type="hidden" id="m-mid">
                        <div class="smart-select-results" id="res-mid"></div>
                    </div>
                </div>
            </div>

            <!-- Hàng 3: Vợ/Chồng (Smart Select) -->
            <div class="form-group">
                <label for="m-pid">Vợ / Chồng</label>
                <div class="smart-select-wrapper">
                    <input type="text" id="m-pid-search" placeholder="Nhập tên vợ/chồng, sau đó nhấn nút Thêm vợ/chồng" autocomplete="off">
                    <input type="hidden" id="m-pid">
                    <div class="smart-select-results" id="res-pid"></div>
                </div>
                <button type="button" id="btn-add-spouse-full" class="btn-control" hidden style="margin-top:8px; height:auto; min-height:36px; padding:8px 12px; color:#c2410c; border-color:#fb923c;">
                    <i class="fas fa-user-plus"></i> Thêm vợ
                </button>
                <div id="extra-spouses-list" style="display:none;"></div>
            </div>

            <!-- Hàng 2: Đời + Phái + Thứ tự -->
            <div class="form-row-compact member-generation-branch-order-row">
                <div class="form-group">
                    <label for="m-generation">Đời thứ</label>
                    <input type="number" id="m-generation" min="1" placeholder="Tự động">
                </div>
                <div class="form-group">
                    <label for="m-branch">Phái</label>
                    <input type="text" id="m-branch" placeholder="VD: Phái Nhất">
                </div>
                <div class="form-group">
                    <label for="m-order">Thứ tự</label>
                    <input type="number" id="m-order" min="1" placeholder="1">
                </div>
            </div>

            <!-- Hàng Tình trạng (Đã chuyển xuống dưới) -->
            <div class="form-group">
                <label>Tình trạng</label>
                <div class="status-toggle-group">
                    <input type="radio" id="status-alive" name="m-is-live" value="1" checked class="hidden-radio" style="display:none !important;" onchange="toggleMemberDeathDate()">
                    <label for="status-alive" class="status-option option-alive">
                        <i class="fas fa-heartbeat"></i> Còn sống
                    </label>

                    <input type="radio" id="status-deceased" name="m-is-live" value="0" class="hidden-radio" style="display:none !important;" onchange="toggleMemberDeathDate()">
                    <label for="status-deceased" class="status-option option-deceased">
                        <i class="fas fa-praying-hands"></i> Đã mất
                    </label>
                </div>
            </div>

            <!-- Hàng 3: Ngày sinh + Ngày mất -->
            <div class="family-lunar-member-dates form-row-compact" id="m-birth-death-row">
                <div class="form-group">
                    <label>Ngày sinh</label>
                    <input type="hidden" id="m-birth">
                    <select id="m-birth-calendar" aria-label="Kiểu lịch ngày sinh"><option value="solar">Dương lịch</option><option value="lunar">Âm lịch</option></select>
                    <div class="family-lunar-date-fields"><input id="m-birth-day" inputmode="numeric" maxlength="2" placeholder="Ngày"><input id="m-birth-month" inputmode="numeric" maxlength="2" placeholder="Tháng"><input id="m-birth-year" inputmode="numeric" maxlength="4" placeholder="Năm"></div>
                    <label class="family-lunar-leap"><input type="checkbox" id="m-birth-leap"> Tháng nhuận</label>
                    <small id="m-birth-preview" class="family-lunar-preview">Có thể chỉ nhập năm nếu không rõ ngày tháng.</small>
                </div>
                <div class="form-group" id="m-death-date-group">
                    <label>Ngày mất</label>
                    <input type="hidden" id="m-death">
                    <select id="m-death-calendar" aria-label="Kiểu lịch ngày mất"><option value="lunar">Âm lịch</option><option value="solar">Dương lịch</option></select>
                    <div class="family-lunar-date-fields"><input id="m-death-day" inputmode="numeric" maxlength="2" placeholder="Ngày"><input id="m-death-month" inputmode="numeric" maxlength="2" placeholder="Tháng"><input id="m-death-year" inputmode="numeric" maxlength="4" placeholder="Năm"></div>
                    <label class="family-lunar-leap"><input type="checkbox" id="m-death-leap"> Tháng nhuận</label>
                    <small id="m-death-preview" class="family-lunar-preview">Ngày giỗ có thể chỉnh riêng bên dưới.</small>
                </div>
            </div>
            <div class="family-lunar-anniversary form-group">
                <label for="m-anniv-day">Ngày giỗ hằng năm (âm lịch)</label>
                <div class="family-lunar-date-fields family-lunar-anniv-fields"><input id="m-anniv-day" inputmode="numeric" maxlength="2" placeholder="Ngày"><input id="m-anniv-month" inputmode="numeric" maxlength="2" placeholder="Tháng"><label class="family-lunar-leap"><input type="checkbox" id="m-anniv-leap"> Tháng nhuận</label></div>
                <small class="family-lunar-preview">Mặc định theo ngày mất âm lịch; có thể sửa nếu ngày giỗ theo lệ gia đình khác.</small>
            </div>

            <!-- Hàng 6: Thông tin khác -->
            <div class="form-row-compact">
                <div class="form-group">
                    <label for="m-job">Nghề nghiệp</label>
                    <input type="text" id="m-job" placeholder="Công việc">
                </div>
                <div class="form-group">
                    <label for="m-phone">Điện thoại</label>
                    <input type="text" id="m-phone" placeholder="Số điện thoại">
                </div>
            </div>
            <div class="form-group">
                <label for="m-address">Địa chỉ</label>
                <input type="text" id="m-address" placeholder="Nơi ở hiện tại">
            </div>
<div class="form-group">
                <label for="m-biography">Hồ sơ - Tiểu sử</label>
                <textarea id="m-biography" placeholder="Tiểu sử, nơi sinh sống, quá trình công tác, đóng góp và kỷ niệm đáng nhớ..." rows="2"></textarea>
            </div>

            <div class="form-group">
                <label for="m-note">Ghi chú</label>
                <textarea id="m-note" placeholder="Ghi chú thêm về thành viên..." rows="2"></textarea>
            </div>

            <!-- Danh sách con cái (Mới) -->
            <div class="form-group" style="margin-top: 15px; padding-top: 15px; border-top: 1px dashed #e5e7eb;">
                <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; margin-bottom:8px;">
                    <label style="margin:0;">Danh sách con cái</label>
                    <button type="button" id="btn-add-child" class="btn-control" style="padding:6px 10px;">
                        <i class="fas fa-plus"></i> Thêm con
                    </button>
                </div>
                <div id="children-list-container" style="background: #f9fafb; padding: 12px; border-radius: 8px; font-size: 14px; color: #4b5563; max-height: 200px; overflow-y: auto; border: 1px solid #f3f4f6;">
                    <em>Chưa có thông tin con cái.</em>
                </div>
            </div>
        

            <!-- Định vị thành viên: tọa độ khai báo thủ công/GPS, không suy đoán từ địa chỉ -->
            <section class="member-location-editor" aria-labelledby="m-location-title">
                <div class="member-location-heading">
                    <strong id="m-location-title"><i class="fas fa-map-marker-alt"></i> Định vị thành viên</strong>
                    <span id="m-location-status">Chưa có tọa độ</span>
                </div>
                <div class="form-row-compact member-location-coordinates">
                    <div class="form-group">
                        <label for="m-latitude">Vĩ độ</label>
                        <input type="number" id="m-latitude" step="any" min="-90" max="90" placeholder="Chưa nhập">
                    </div>
                    <div class="form-group">
                        <label for="m-longitude">Kinh độ</label>
                        <input type="number" id="m-longitude" step="any" min="-180" max="180" placeholder="Chưa nhập">
                    </div>
                </div>
                <div class="form-row-compact member-location-coordinates">
                    <div class="form-group">
                        <label for="m-gps-province">Tỉnh / Thành phố</label>
                        <input type="text" id="m-gps-province" maxlength="120" placeholder="Không bắt buộc">
                    </div>
                    <div class="form-group">
                        <label for="m-gps-ward">Xã / Phường</label>
                        <input type="text" id="m-gps-ward" maxlength="120" placeholder="Không bắt buộc">
                    </div>
                </div>
                <div class="form-group">
                    <label for="m-gps-hamlet">Thôn / Xóm</label>
                    <input type="text" id="m-gps-hamlet" maxlength="180" placeholder="Không bắt buộc">
                </div>
                <div class="member-location-actions">
                    <button type="button" class="btn-control" id="m-location-current"><i class="fas fa-location-crosshairs"></i> Lấy vị trí thiết bị</button>
                    <button type="button" class="btn-control" id="m-location-clear"><i class="fas fa-eraser"></i> Xóa tọa độ</button>
                </div>
                <div id="m-location-map" role="application" aria-label="Bản đồ chọn vị trí thành viên"></div>
                <small class="member-location-help">Chạm hoặc nhấp lên bản đồ để đặt ghim. Có thể kéo ghim để điều chỉnh. Địa chỉ không tự chuyển thành tọa độ.</small>
                <label class="member-location-precision"><input type="checkbox" id="m-gps-exact" checked> Vị trí chính xác (tọa độ tại địa điểm)</label>
            </section>
        </form>
    </div>
    <div class="modal-footer form-actions">
        <!-- Form Sửa có nút Xóa -->
        <button type="button" id="btn-delete-member" onclick="deleteMember()" style="display:inline-block;">
            <i class="fas fa-trash"></i> Xóa
        </button>
        <button type="button" class="btn-cancel" onclick="closeModal()">Hủy</button>
        <button type="button" class="btn-save" onclick="saveMember()">Lưu</button>
    </div>
    `;
}

// Biến lưu file ảnh đã nén tạm thời
let compressedAvatarBlob = null;

// Hàm nén ảnh client-side (Canvas)
function compressImage(file, maxWidth = 200, quality = 0.7, crop = true) {
    return new Promise((resolve, reject) => {
        const objectUrl = URL.createObjectURL(file);
        const img = new Image();
        img.onload = () => {
            URL.revokeObjectURL(objectUrl);
            const canvas = document.createElement('canvas');
            let width = img.width;
            let height = img.height;
            const ctx = canvas.getContext('2d');
            if (crop) {
                const minSize = Math.min(width, height);
                canvas.width = maxWidth;
                canvas.height = maxWidth;
                const sx = (width - minSize) / 2;
                const sy = (height - minSize) / 2;
                ctx.drawImage(img, sx, sy, minSize, minSize, 0, 0, maxWidth, maxWidth);
            } else {
                if (width > height && width > maxWidth) {
                    height *= maxWidth / width;
                    width = maxWidth;
                } else if (height >= width && height > maxWidth) {
                    width *= maxWidth / height;
                    height = maxWidth;
                }
                canvas.width = width;
                canvas.height = height;
                ctx.drawImage(img, 0, 0, width, height);
            }
            canvas.toBlob(blob => {
                if (blob) resolve(blob);
                else reject(new Error('Canvas to Blob failed'));
            }, 'image/jpeg', quality);
        };
        img.onerror = error => {
            URL.revokeObjectURL(objectUrl);
            reject(error);
        };
        img.src = objectUrl;
    });
}

// Hàm xử lý xem trước ảnh khi chọn file
window.handleAvatarSelect = async function(input) {
    if (input.files && input.files[0]) {
        const removeAvatarInput = document.getElementById('m-remove-avatar');
        if (removeAvatarInput) {
            removeAvatarInput.checked = false;
            toggleAvatarRemovalPreview(removeAvatarInput);
        }
        try {
            const file = input.files[0];
            // Nén ảnh xuống 200x200px, chất lượng 70%, CÓ CẮT VUÔNG (mặc định)
            const compressedBlob = await compressImage(file, 200, 0.7);
            compressedAvatarBlob = compressedBlob;

            // Tạo URL preview từ blob đã nén
            const previewUrl = URL.createObjectURL(compressedBlob);
            previewAvatarFile(previewUrl);
        } catch (e) {
            console.error("Lỗi nén ảnh:", e);
            // Preview ảnh gốc bằng object URL, không tạo data URI/Base64.
            previewAvatarFile(URL.createObjectURL(input.files[0]));
        }
    }
}

function previewAvatarFile(src) {
    const img = document.getElementById('avatar-preview-img');
    const icon = document.getElementById('avatar-placeholder-icon');
    if (src) {
        img.src = src; img.style.display = 'block'; icon.style.display = 'none';
    } else {
        img.src = ''; img.style.display = 'none'; icon.style.display = 'block';
    }
}

function toggleAvatarRemovalPreview(checkbox) {
    const img = document.getElementById('avatar-preview-img');
    if (!img) return;
    img.classList.toggle('avatar-marked-for-removal', Boolean(checkbox?.checked));
}

// Kiểm tra huyết thống từ cả hai nhánh cha và mẹ ngay trên giao diện.
function isBloodRelatedInCurrentForm(candidateId) {
    const selfId = String(currentEditingId || '__new_member__');
    const draft = currentEditingId
        ? { ...(allMembers.find(member => String(member.id) === String(currentEditingId)) || {}), id: selfId }
        : { id: selfId };
    draft.fid = document.getElementById('m-fid')?.value || draft.fid || '';
    draft.mid = document.getElementById('m-mid')?.value || draft.mid || '';

    const byId = new Map(allMembers.map(member => [String(member.id), member]));
    byId.set(selfId, draft);
    const ancestorsOf = startId => {
        const visited = new Set();
        const queue = [String(startId)];
        while (queue.length) {
            const id = queue.shift();
            if (!id || visited.has(id)) continue;
            visited.add(id);
            const member = byId.get(id);
            if (!member) continue;
            for (const parentId of [member.fid, member.mid]) {
                const normalized = String(parentId || '').trim();
                if (normalized && normalized !== '0' && byId.has(normalized) && !visited.has(normalized)) {
                    queue.push(normalized);
                }
            }
        }
        return visited;
    };

    const candidate = String(candidateId || '');
    if (!candidate || candidate === selfId) return true;
    const ownAncestors = ancestorsOf(selfId);
    const candidateAncestors = ancestorsOf(candidate);
    for (const ancestorId of ownAncestors) {
        if (candidateAncestors.has(ancestorId)) return true;
    }
    return false;
}

// Hàm thiết lập Smart Search cho các ô input
function setupSmartSearch(inputId, hiddenId, resultId, filterFn) {
   const searchInput = document.getElementById(inputId);
   const hiddenInput = document.getElementById(hiddenId);
   const resultsDiv = document.getElementById(resultId);

   if (!searchInput || !resultsDiv) return;

   searchInput.addEventListener('input', () => {
        const query = normalizeVietnameseSearchText(searchInput.value);
        hiddenInput.value = '';
        resultsDiv.innerHTML = '';
        
        let dataSource = allMembers.filter(filterFn);
        // Loại bỏ chính mình khỏi danh sách (nếu đang sửa)
        if (currentEditingId) {
            dataSource = dataSource.filter(m => String(m.id) !== String(currentEditingId));
        }
        // Với ô vợ/chồng: loại mọi người có quan hệ huyết thống đã ghi nhận,
        // kể cả khi bật đa thê hoặc người đó chưa có PID.
        if (hiddenId === 'm-pid') {
            dataSource = dataSource.filter(member =>
                !isBloodRelatedInCurrentForm(member.id)
            );
            dataSource = dataSource.filter(member =>
                !member.pid || (currentEditingId && String(member.pid) === String(currentEditingId))
                || (document.getElementById('m-gender')?.value === 'Nữ' && member.gender === 'Nam')
            );
        }

        const matched = query ? dataSource.filter(member =>
            normalizeVietnameseSearchText(member.full_name || '').includes(query) ||
            String(member.id) === query.trim()
        ) : [];
        
        matched.forEach(member => {
            const item = document.createElement('div');
            item.textContent = `${member.full_name} (ID ${member.id}, Đời ${member.generation})`;
            item.onclick = event => {
                event.stopPropagation();
                searchInput.value = member.full_name;
                hiddenInput.value = member.id;
                resultsDiv.style.display = 'none';
                
                // Tự động tính đời
                const genInput = document.getElementById('m-generation');
                if (genInput && !genInput.value) {
                    if (hiddenId === 'm-pid') genInput.value = member.generation;
                    else genInput.value = (parseInt(member.generation) || 0) + 1;
                }

                // --- Tự động điền Phái khi chọn Cha hoặc Mẹ ---
                const branchInput = document.getElementById('m-branch');
                if (branchInput && !branchInput.value && (hiddenId === 'm-fid' || hiddenId === 'm-mid')) {
                    branchInput.value = member.branch || '';
                }

                // Tự điền cha/mẹ còn thiếu dựa trên liên kết vợ/chồng đã biết.
                if (hiddenId === 'm-fid') {
                    const knownMotherIds = new Set(allMembers
                        .filter(child => String(child.fid) === String(member.id) && child.mid)
                        .map(child => String(child.mid)));
                    const mothersById = new Map();
                    allMembers.forEach(person => {
                        const isSpouse = person.gender === 'Nữ' &&
                            (String(person.pid) === String(member.id) || String(member.pid) === String(person.id));
                        if (person.gender === 'Nữ' &&
                            (isSpouse || knownMotherIds.has(String(person.id)))) {
                            mothersById.set(String(person.id), person);
                        }
                    });
                    const mothers = Array.from(mothersById.values());
                    const motherInput = document.getElementById('m-mid');
                    const motherSearch = document.getElementById('m-mid-search');
                    const motherResults = document.getElementById('res-mid');
                    if (motherInput && motherSearch && motherResults && !motherInput.value) {
                        motherResults.innerHTML = '';
                        motherSearch.placeholder = 'Tìm tên mẹ...';
                        if (mothers.length === 1) {
                            motherSearch.value = mothers[0].full_name;
                            motherInput.value = mothers[0].id;
                        } else if (mothers.length > 1 && motherResults) {
                            motherSearch.placeholder = `Chọn mẹ phù hợp (${mothers.length} người)`;
                            mothers.forEach(mother => {
                                const option = document.createElement('div');
                                option.textContent = `${mother.full_name} (ID ${mother.id}, Đời ${mother.generation})`;
                                option.onclick = () => {
                                    motherSearch.value = mother.full_name;
                                    motherInput.value = mother.id;
                                    motherSearch.placeholder = 'Tìm tên mẹ...';
                                    motherResults.style.display = 'none';
                                };
                                motherResults.appendChild(option);
                            });
                            motherResults.style.display = 'block';
                        } else {
                            motherResults.style.display = 'none';
                        }
                    }
                } else if (hiddenId === 'm-mid') {
                    const fathers = allMembers.filter(person =>
                        person.gender === 'Nam' &&
                        (String(person.pid) === String(member.id) || String(member.pid) === String(person.id))
                    );
                    const father = fathers.length === 1 ? fathers[0] : null;
                    if (father && !document.getElementById('m-fid').value) {
                        document.getElementById('m-fid-search').value = father.full_name;
                        document.getElementById('m-fid').value = father.id;
                    }
                }

                // --- BỔ SUNG: Tự động tính Con thứ (Order) ---
                if (hiddenId === 'm-fid' || hiddenId === 'm-mid') {
                    const parentId = member.id;
                    // Tìm các anh chị em (đã có trong DB) của người đang thêm
                    const siblings = allMembers.filter(s => String(s.fid) === String(parentId) || String(s.mid) === String(parentId));
                    
                    let maxOrder = 0;
                    if (siblings.length > 0) {
                        maxOrder = siblings.reduce((max, s) => Math.max(max, parseInt(s.order) || 0), 0);
                    }
                    
                    const orderInput = document.getElementById('m-order');
                    if (orderInput) orderInput.value = maxOrder + 1;
                }

                // --- BỔ SUNG: Logic khi chọn Vợ/Chồng (m-pid) ---
                if (hiddenId === 'm-pid') {
                    // 1. Điền Phái và Đời theo chồng/vợ
                    if (branchInput && !branchInput.value) branchInput.value = member.branch || '';
                    if (genInput) genInput.value = member.generation || '';

                    // 2. Tính Order (Thứ tự hôn phối)
                    const spouseId = member.id;
                    // Tìm những người đã kết hôn với người này (pid trỏ về member.id)
                    const existingSpouses = allMembers.filter(m => String(m.pid) === String(spouseId));
                    
                    let maxOrder = 0;
                    if (existingSpouses.length > 0) {
                        maxOrder = existingSpouses.reduce((max, s) => Math.max(max, parseInt(s.order) || 0), 0);
                    }
                    
                    const orderInput = document.getElementById('m-order');
                    if (orderInput) orderInput.value = maxOrder + 1;
                }
            };
            resultsDiv.appendChild(item);
        });

        const trimmedQuery = searchInput.value.trim();
        const normalizeName = value => normalizeVietnameseSearchText(value);
        const exactMatchExists = dataSource.some(member =>
            normalizeName(member.full_name) === normalizeName(trimmedQuery) ||
            String(member.id) === trimmedQuery
        );
        const parent = hiddenId === 'm-pid' && currentEditingId
            ? allMembers.find(member => String(member.id) === String(currentEditingId))
            : null;
        const parentHasSpouse = parent && allMembers.some(member =>
            String(member.id) !== String(parent.id) &&
            (String(member.pid) === String(parent.id) || String(parent.pid) === String(member.id))
        );

        const canCreateSpouse = parent && (!parentHasSpouse || parent.gender === 'Nam');
        if ([...trimmedQuery.trim()].length >= 2 && !exactMatchExists && canCreateSpouse) {
            const createOption = document.createElement('div');
            createOption.className = 'create-spouse-option';
            const spouseLabel = parent.gender === 'Nam' ? 'vợ' : 'chồng';
            createOption.innerHTML = `<i class="fas fa-user-plus" aria-hidden="true"></i> Thêm ${spouseLabel}`;
            createOption.setAttribute('role', 'button');
            createOption.tabIndex = 0;
            const createSpouse = async () => {
                if (createOption.dataset.creating === 'true') return;
                createOption.dataset.creating = 'true';
                createOption.textContent = 'Đang tạo thành viên...';
                try {
                    const spouseRecords = allMembers.filter(member =>
                        String(member.id) !== String(parent.id) &&
                        (String(member.pid) === String(parent.id) || String(parent.pid) === String(member.id))
                    );
                    const nextOrder = spouseRecords.reduce((maxOrder, member) =>
                        Math.max(maxOrder, Number.parseInt(member.order, 10) || 0), 0
                    ) + 1;
                    const branch = parent.branch || getInputBranch() || '';
                    const branchQuery = getInputBranch()
                        ? `?branch=${encodeURIComponent(getInputBranch())}`
                        : '';
                    const response = await fetch(`${API_URL}/api/members${branchQuery}`, {
                        method: 'POST',
                        headers: {
                            'Authorization': `Bearer ${localStorage.getItem('token')}`,
                            'Content-Type': 'application/json'
                        },
                        body: JSON.stringify({
                            full_name: trimmedQuery,
                            gender: parent.gender === 'Nam' ? 'Nữ' : 'Nam',
                            pid: parent.id,
                            generation: Number.parseInt(parent.generation, 10) || 1,
                            branch,
                            order: nextOrder,
                            is_live: '1',
                            allow_multiple_wives: parent.gender === 'Nam'
                        })
                    });
                    const savedSpouse = await response.json();
                    if (!response.ok) {
                        throw new Error(savedSpouse.message || 'Không thể tạo thành viên mới.');
                    }

                    allMembers.push(savedSpouse);
                    parent.pid = savedSpouse.id;
                    hiddenInput.value = savedSpouse.id;
                    searchInput.value = savedSpouse.full_name;
                    resultsDiv.style.display = 'none';
                    showToast(`Đã tạo ${savedSpouse.full_name} và liên kết vợ/chồng với ${parent.full_name}.`);
                    window.setTimeout(() => {
                        try {
                            renderData(allMembers);
                        } catch (error) {
                            console.error('Đã tạo vợ/chồng nhưng không thể làm mới giao diện:', error);
                            showToast('Đã tạo thành viên nhưng chưa thể cập nhật giao diện. Vui lòng tải lại trang.', 'error');
                        }
                    }, 0);
                } catch (error) {
                    console.error('Lỗi tạo nhanh vợ/chồng:', error);
                    showToast(error.message || 'Không thể tạo thành viên mới.', 'error');
                    createOption.dataset.creating = 'false';
                    createOption.innerHTML = `<i class="fas fa-user-plus" aria-hidden="true"></i> Thêm ${spouseLabel}`;
                }
            };
            createOption.addEventListener('click', createSpouse);
            createOption.addEventListener('keydown', event => {
                if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    createSpouse();
                }
            });
            resultsDiv.appendChild(createOption);
        }
        
        resultsDiv.style.display = resultsDiv.childElementCount > 0 ? 'block' : 'none';
    });

    // Ẩn kết quả khi click ra ngoài
    document.addEventListener('click', (e) => {
        if (e.target !== searchInput) resultsDiv.style.display = 'none';
    });
}

function canEditTreeMember(memberId) {
    const member = allMembers.find(item => String(item.id) === String(memberId));
    if (!member) return false;
    if (isAdmin()) return true;
    const branchCode = getInputBranch();
    return !!branchCode && String(member.branch) === branchCode;
}
window.canEditTreeMember = canEditTreeMember;

function editTreeMember(memberId, event) {
    if (!canEditTreeMember(memberId)) {
        showToast('Bạn không có quyền sửa thành viên này.', 'error');
        return;
    }
    window.openEditModal(memberId, event);
}
window.editTreeMember = editTreeMember;


function familyLunarPad(value) { return String(value ?? '').padStart(2,'0'); }
function familyLunarFormatLegacy(mode, day, month, year) {
    const d=String(day||'').trim(),m=String(month||'').trim(),y=String(year||'').trim();
    if(!d&&!m&&!y)return '';
    const value=(d&&m?familyLunarPad(d)+'/'+familyLunarPad(m):'')+(y?(d&&m?'/':'')+y:'');
    return mode==='lunar' ? 'ÂL '+value : value;
}
function familyLunarParseLegacy(value, defaultMode) {
    const text=String(value||'').trim();
    const lunar=/^(?:ÂL\s*)/i.test(text);
    const clean=text.replace(/^ÂL\s*/i,'').replace(/\s*(?:âm lịch|dương lịch)$/i,'').trim();
    const parts=clean.includes('/')?clean.split('/').map(x=>x.trim()):['','',clean];
    if(parts.length===2)parts.push('');
    return {mode:lunar?'lunar':defaultMode,day:parts[0]||'',month:parts[1]||'',year:parts[2]||(/^\d{4}$/.test(clean)?clean:''),leap:false};
}
function familyLunarDateValue(prefix) {
    const mode=document.getElementById(prefix+'-calendar')?.value||'solar';
    const day=document.getElementById(prefix+'-day')?.value.trim()||'';
    const month=document.getElementById(prefix+'-month')?.value.trim()||'';
    const year=document.getElementById(prefix+'-year')?.value.trim()||'';
    const leap=!!document.getElementById(prefix+'-leap')?.checked;
    return {mode,day,month,year,leap};
}
function familyLunarPreview(prefix) {
    const v=familyLunarDateValue(prefix);
    const hidden=document.getElementById(prefix==='m-birth'?'m-birth':'m-death');
    const preview=document.getElementById(prefix+'-preview');
    if(hidden) hidden.value=familyLunarFormatLegacy(v.mode,v.day,v.month,v.year);
    if(!preview)return;
    const d=Number(v.day),m=Number(v.month),y=Number(v.year);
    if(!v.day&&!v.month&&v.year){preview.textContent='Chỉ lưu năm '+v.year+(v.mode==='lunar'?' âm lịch':' dương lịch')+'.';return;}
    if(v.day&&v.month&&v.year&&window.VietnameseLunarCalendar){
        const cal=window.VietnameseLunarCalendar;
        const converted=v.mode==='lunar'?cal.lunarToSolar(d,m,y,v.leap):cal.solarToLunar(d,m,y);
        if(!converted){preview.textContent='Ngày không hợp lệ hoặc không tồn tại trong lịch đã chọn.';preview.dataset.valid='false';return;}
        preview.dataset.valid='true';
        preview.textContent=v.mode==='lunar'
            ? 'Dương lịch tương ứng: '+familyLunarPad(converted.day)+'/'+familyLunarPad(converted.month)+'/'+converted.year
            : 'Âm lịch tương ứng: '+converted.day+'/'+converted.month+(converted.isLeapMonth?' nhuận':'')+'/'+converted.year;
        return;
    }
    preview.dataset.valid='true';
    preview.textContent='Có thể chỉ nhập năm nếu không rõ ngày tháng.';
}
function familyLunarReadMember(member,prefix,defaultMode) {
    const stem=prefix==='m-birth'?'birth':'death';
    const hasStructured=member && (member[stem+'_lunar_year']||member[stem+'_lunar_month']||member[stem+'_lunar_day']);
    let v;
    if(hasStructured) v={mode:'lunar',day:member[stem+'_lunar_day']||'',month:member[stem+'_lunar_month']||'',year:member[stem+'_lunar_year']||'',leap:!!member[stem+'_lunar_is_leap']};
    else {
        v=familyLunarParseLegacy(member?.[stem+'_date'],defaultMode);
        if(member?.[stem+'_calendar'])v.mode=member[stem+'_calendar'];
    }
    document.getElementById(prefix+'-calendar').value=v.mode;
    document.getElementById(prefix+'-day').value=v.day;
    document.getElementById(prefix+'-month').value=v.month;
    document.getElementById(prefix+'-year').value=v.year;
    document.getElementById(prefix+'-leap').checked=!!v.leap;
    familyLunarPreview(prefix);
}
function setupFamilyLunarMemberForm(member=null) {
    familyLunarReadMember(member,'m-birth','solar');
    familyLunarReadMember(member,'m-death','lunar');
    const annDay=document.getElementById('m-anniv-day'),annMonth=document.getElementById('m-anniv-month'),annLeap=document.getElementById('m-anniv-leap');
    if(annDay){
        annDay.value=member?.death_anniv_lunar_day || member?.death_lunar_day || '';
        annMonth.value=member?.death_anniv_lunar_month || member?.death_lunar_month || '';
        annLeap.checked=member?.death_anniv_lunar_day ? !!member.death_anniv_lunar_is_leap : !!member?.death_lunar_is_leap;
    }
    ['m-birth','m-death'].forEach(prefix=>{
        ['calendar','day','month','year','leap'].forEach(suffix=>{
            const el=document.getElementById(prefix+'-'+suffix);
            if(el)el.addEventListener(suffix==='calendar'||suffix==='leap'?'change':'input',()=>familyLunarPreview(prefix));
        });
    });
}
function familyLunarPayload(prefix) {
    const v=familyLunarDateValue(prefix);
    const stem=prefix==='m-birth'?'birth':'death';
    const result={[stem+'_calendar']:v.mode};
    const d=Number(v.day),m=Number(v.month),y=Number(v.year);
    if(v.mode==='lunar'){
        if(v.day)result[stem+'_lunar_day']=d;
        if(v.month)result[stem+'_lunar_month']=m;
        if(v.year)result[stem+'_lunar_year']=y;
        result[stem+'_lunar_is_leap']=!!v.leap;
        if(v.day&&(!Number.isInteger(d)||d<1||d>30))throw new Error('Ngày âm lịch '+(stem==='birth'?'sinh':'mất')+' không hợp lệ.');
        if(v.month&&(!Number.isInteger(m)||m<1||m>12))throw new Error('Tháng âm lịch không hợp lệ.');
        if(v.year&&(!Number.isInteger(y)||y<1200||y>2200))throw new Error('Năm âm lịch phải trong khoảng 1200–2200.');
        if(v.day&&v.month&&v.year&&!window.VietnameseLunarCalendar.lunarToSolar(d,m,y,v.leap))throw new Error('Ngày âm lịch không tồn tại (hãy kiểm tra tháng nhuận hoặc ngày 30).');
    }
    return result;
}
function familyMemberLunarPayload() {
    familyLunarPreview('m-birth'); familyLunarPreview('m-death');
    const birth=familyLunarDateValue('m-birth'),death=familyLunarDateValue('m-death');
    const payload={...familyLunarPayload('m-birth'),...familyLunarPayload('m-death')};
    if(birth.mode==='solar'){
        ['birth_lunar_year','birth_lunar_month','birth_lunar_day','birth_lunar_is_leap'].forEach(k=>payload[k]=null);
        if(birth.day&&birth.month&&birth.year){
            const d=Number(birth.day),m=Number(birth.month),y=Number(birth.year);
            const lunar=window.VietnameseLunarCalendar.solarToLunar(d,m,y);
            if(!lunar)throw new Error('Ngày sinh dương lịch không hợp lệ.');
            payload.birth_lunar_year=lunar.year;payload.birth_lunar_month=lunar.month;payload.birth_lunar_day=lunar.day;payload.birth_lunar_is_leap=lunar.isLeapMonth;
        }
    }
    if(death.mode==='solar'){
        ['death_lunar_year','death_lunar_month','death_lunar_day','death_lunar_is_leap'].forEach(k=>payload[k]=null);
        if(death.day&&death.month&&death.year){
            const d=Number(death.day),m=Number(death.month),y=Number(death.year);
            const lunar=window.VietnameseLunarCalendar.solarToLunar(d,m,y);
            if(!lunar)throw new Error('Ngày mất dương lịch không hợp lệ.');
            payload.death_lunar_year=lunar.year;payload.death_lunar_month=lunar.month;payload.death_lunar_day=lunar.day;payload.death_lunar_is_leap=lunar.isLeapMonth;
        }
    }
    const annDay=Number(document.getElementById('m-anniv-day').value),annMonth=Number(document.getElementById('m-anniv-month').value);
    if(document.getElementById('m-anniv-day').value||document.getElementById('m-anniv-month').value){
        if(!Number.isInteger(annDay)||annDay<1||annDay>30||!Number.isInteger(annMonth)||annMonth<1||annMonth>12)throw new Error('Ngày giỗ âm lịch không hợp lệ.');
        payload.death_anniv_lunar_day=annDay;payload.death_anniv_lunar_month=annMonth;payload.death_anniv_lunar_is_leap=!!document.getElementById('m-anniv-leap').checked;
    }else{
        payload.death_anniv_lunar_day=death.mode==='lunar'?death.day?Number(death.day):null:(payload.death_lunar_day||null);
        payload.death_anniv_lunar_month=death.mode==='lunar'?death.month?Number(death.month):null:(payload.death_lunar_month||null);
        payload.death_anniv_lunar_is_leap=death.mode==='lunar'?!!death.leap:!!payload.death_lunar_is_leap;
    }
    return payload;
}

async function saveMember(afterSave = 'close') {
    if (memberMutationInFlight) return;
    // --- FIX: Chụp lại ID hiện tại vào một biến cục bộ ---
    // Điều này tránh các lỗi liên quan đến race condition hoặc state bị thay đổi bất ngờ.
    const memberIdForSave = currentEditingId;
    const nameInput = document.getElementById('m-name');
    const genderInput = document.getElementById('m-gender');
    const birthInput = document.getElementById('m-birth');
    const deathInput = document.getElementById('m-death');
    const jobInput = document.getElementById('m-job');
    const phoneInput = document.getElementById('m-phone');
    const addressInput = document.getElementById('m-address');
    const branchInput = document.getElementById('m-branch');
    const fidInput = document.getElementById('m-fid');
    const midInput = document.getElementById('m-mid');
    const pidInput = document.getElementById('m-pid'); // Thêm input cho Vợ/Chồng
    const genInput = document.getElementById('m-generation');
    const orderInput = document.getElementById('m-order');
    // --- BỔ SUNG: Lấy dữ liệu Ghi chú & Tình trạng ---
    const noteInput = document.getElementById('m-note');
    const biographyInput = document.getElementById('m-biography');
    const isLiveInput = document.querySelector('input[name="m-is-live"]:checked');
    const avatarInput = document.getElementById('m-avatar');
    const shouldRemoveAvatar = document.getElementById('m-remove-avatar')?.checked || false;
    let lunarPayload;
    try { lunarPayload = familyMemberLunarPayload(); } catch (error) { alert(error.message); return; }

    // Họ tên phải có ít nhất 2 ký tự sau khi loại bỏ khoảng trắng.
    const normalizedName = nameInput?.value.trim() || '';
    if (!normalizedName) {
        alert("Vui lòng nhập họ tên!");
        nameInput?.focus();
        return;
    }
    if ([...normalizedName].length < 2) {
        alert("Họ tên phải có ít nhất 2 ký tự.");
        nameInput?.focus();
        return;
    }

    // Cảnh báo hồ sơ có khả năng trùng trước khi thêm thủ công.
    if (!memberIdForSave) {
        const normalizedCandidate = normalizeVietnameseSearchText(normalizedName);
        const candidateBirthYear = (String(birthInput?.value || '').match(/(?:18|19|20|21)[0-9]{2}/) || [])[0] || '';
        const possibleDuplicates = allMembers.filter(member => {
            if (normalizeVietnameseSearchText(member.full_name) !== normalizedCandidate) return false;
            if (member.gender && genderInput?.value && member.gender !== genderInput.value) return false;
            const existingBirthYear = (String(member.birth_date || '').match(/(?:18|19|20|21)[0-9]{2}/) || [])[0] || '';
            return !candidateBirthYear || !existingBirthYear || candidateBirthYear === existingBirthYear;
        });
        if (possibleDuplicates.length) {
            const examples = possibleDuplicates.slice(0, 4).map(member =>
                '• ' + member.full_name + ' (ID ' + member.id + (member.birth_date ? ', ' + member.birth_date : '') + ')'
            ).join('\n');
            const more = possibleDuplicates.length > 4 ? '\n… và ' + (possibleDuplicates.length - 4) + ' hồ sơ khác' : '';
            if (!window.confirm('Có ' + possibleDuplicates.length + ' hồ sơ có thể trùng tên/thông tin:\n' + examples + more + '\n\nBạn đã kiểm tra và vẫn muốn tạo thành viên mới?')) return;
        }
    }

    // Tự động tính đời (Generation) dựa trên cha/mẹ hoặc vợ/chồng
    // Ưu tiên giá trị nhập tay
    let generation = genInput && genInput.value ? parseInt(genInput.value) : null;
    const fid = fidInput ? fidInput.value : null;
    const mid = midInput ? midInput.value : null;
    const pid = pidInput ? pidInput.value : null;
    const relationshipSearches = [
        { label: 'cha', search: document.getElementById('m-fid-search'), id: fidInput },
        { label: 'mẹ', search: document.getElementById('m-mid-search'), id: midInput }
    ];
    const unselectedRelationship = relationshipSearches.find(({ search, id }) =>
        search?.value.trim() && !id?.value
    );
    if (unselectedRelationship) {
        alert(`Vui lòng chọn ${unselectedRelationship.label} từ danh sách kết quả để liên kết chính xác.`);
        unselectedRelationship.search.focus();
        return;
    }

    // Vợ/chồng là quan hệ tùy chọn. Nếu chỉ gõ tên nhưng chưa chọn
    // một kết quả hợp lệ, coi như người dùng không muốn tạo liên kết PID.
    const spouseSearchInput = document.getElementById('m-pid-search');
    if (spouseSearchInput && !pidInput?.value) {
        spouseSearchInput.value = '';
    }
    if (!memberIdForSave && allMembers.length > 0 && !fid && !mid && !pid &&
        !window.confirm('Thành viên này chưa được liên kết với cha, mẹ hoặc vợ/chồng. Bạn có chắc muốn thêm không?')) {
        return;
    }

    if (!generation) {
        if (fid || mid) {
            const parent = allMembers.find(m => m.id == (fid || mid));
            if (parent) {
                generation = (parent.generation || 0) + 1;
            }
        } else if (pid) {
            // Nếu không có cha mẹ nhưng có vợ/chồng, lấy cùng đời với vợ/chồng
            const spouse = allMembers.find(m => m.id == pid);
            if (spouse) {
                generation = spouse.generation || 1;
            }
        } else {
            generation = 1;
        }
    }

    const orderVal = (orderInput && orderInput.value) ? parseInt(orderInput.value) : 1;
    const finalOrder = isNaN(orderVal) ? 1 : orderVal;
    const linkedSpouse = pid
        ? allMembers.find(member => String(member.id) === String(pid))
        : null;
    const allowMultipleWives = genderInput?.value === 'Nữ' &&
        linkedSpouse?.gender === 'Nam';

    // Kiểm tra lại huyết thống ngay trước khi gửi; máy chủ vẫn kiểm tra độc lập.
    if (pid && isBloodRelatedInCurrentForm(pid)) {
        alert('Không thể liên kết vợ/chồng: người được chọn có quan hệ huyết thống theo dữ liệu cha/mẹ đã ghi nhận.');
        return;
    }

    // Không cho phép ghi đè liên kết PID hiện có, trừ trường hợp đa thê đã được hỗ trợ.
    if (pid && linkedSpouse?.pid &&
        String(linkedSpouse.pid) !== String(memberIdForSave || '') &&
        !allowMultipleWives) {
        alert('Người được chọn đã có liên kết PID. Vui lòng chọn người chưa có PID.');
        return;
    }

    // --- FIX: Kiểm tra xem có ảnh mới không để chọn phương thức gửi (FormData vs JSON) ---
    const hasNewImage = compressedAvatarBlob || (avatarInput && avatarInput.files[0]);
    
    const token = localStorage.getItem('token');
    const createBranch = !memberIdForSave ? getInputBranch() : null;
    const url = memberIdForSave
        ? `${API_URL}/api/members/${encodeURIComponent(memberIdForSave)}`
        : `${API_URL}/api/members${createBranch ? `?branch=${encodeURIComponent(createBranch)}` : ''}`;
    const method = memberIdForSave ? 'PUT' : 'POST';
    
    let body;
    let headers = { 'Authorization': `Bearer ${token}` };

    if (hasNewImage) {
        // Có ảnh -> Bắt buộc dùng FormData (Multipart)
        const formData = new FormData();
        formData.append('full_name', nameInput.value.trim());
        formData.append('gender', genderInput ? genderInput.value : 'Nam');
        formData.append('birth_date', birthInput ? birthInput.value.trim() : '');
        formData.append('death_date', deathInput ? deathInput.value.trim() : '');
        formData.append('job', jobInput ? jobInput.value.trim() : '');
        formData.append('phone', phoneInput ? phoneInput.value.trim() : '');
        formData.append('address', addressInput ? addressInput.value.trim() : '');
        ['latitude','longitude'].forEach(key => formData.append(key, document.getElementById('m-' + key)?.value || ''));
        formData.append('gps_province', document.getElementById('m-gps-province')?.value.trim() || '');
        formData.append('gps_ward', document.getElementById('m-gps-ward')?.value.trim() || '');
        formData.append('gps_hamlet', document.getElementById('m-gps-hamlet')?.value.trim() || '');
        formData.append('gps_precision', document.getElementById('m-gps-exact')?.checked ? 'exact' : 'ward');
        formData.append('branch', branchInput ? branchInput.value.trim() : '');
        if (fid) formData.append('fid', fid);
        if (mid) formData.append('mid', mid);
        if (pid) formData.append('pid', pid);
        if (allowMultipleWives) formData.append('allow_multiple_wives', 'true');
        formData.append('generation', generation);
        formData.append('order', finalOrder);
        formData.append('note', noteInput ? noteInput.value.trim() : '');
        formData.append('biography', biographyInput ? biographyInput.value.trim() : '');
        formData.append('is_live', isLiveInput ? isLiveInput.value : '1');
        Object.entries(lunarPayload).forEach(([key,value])=>formData.append(key,value===null?'':String(value)));

        if (compressedAvatarBlob) {
            formData.append('image', compressedAvatarBlob, 'avatar.jpg');
        } else {
            formData.append('image', avatarInput.files[0]);
        }
        body = formData;
    } else {
        // Không có ảnh -> Dùng JSON (An toàn hơn, tránh lỗi upload server)
        const data = {
            full_name: nameInput.value.trim(),
            gender: genderInput ? genderInput.value : 'Nam',
            birth_date: birthInput ? birthInput.value.trim() : '',
            death_date: deathInput ? deathInput.value.trim() : '',
            job: jobInput ? jobInput.value.trim() : '',
            phone: phoneInput ? phoneInput.value.trim() : '',
            address: addressInput ? addressInput.value.trim() : '',
            latitude: document.getElementById('m-latitude')?.value || null,
            longitude: document.getElementById('m-longitude')?.value || null,
            gps_province: document.getElementById('m-gps-province')?.value.trim() || '',
            gps_ward: document.getElementById('m-gps-ward')?.value.trim() || '',
            gps_hamlet: document.getElementById('m-gps-hamlet')?.value.trim() || '',
            gps_precision: document.getElementById('m-gps-exact')?.checked ? 'exact' : 'ward',
            branch: branchInput ? branchInput.value.trim() : '',
            generation: generation,
            order: finalOrder,
            note: noteInput ? noteInput.value.trim() : '',
            biography: biographyInput ? biographyInput.value.trim() : '',
            is_live: isLiveInput ? isLiveInput.value : '1',
            ...lunarPayload
        };
        if (fid) data.fid = fid;
        if (mid) data.mid = mid;
        if (pid) data.pid = pid;
        if (allowMultipleWives) data.allow_multiple_wives = true;
        
        // Gửi cờ yêu cầu xóa ảnh nếu được chọn và không có ảnh mới nào được tải lên
        if (shouldRemoveAvatar) {
            data.remove_image = true;
        }

        body = JSON.stringify(data);
        headers['Content-Type'] = 'application/json';
    }

    memberMutationInFlight = true;
    const saveButtons = Array.from(document.querySelectorAll('#add-member-modal .form-actions .btn-save'));
    const originalSaveButtonTexts = saveButtons.map(button => button.textContent);
    saveButtons.forEach(button => {
        button.disabled = true;
        button.textContent = 'Đang lưu...';
    });

    try {
        const res = await fetch(url, {
            method: method,
            headers: headers,
            body: body
        });

        if (!res.ok) {
            const errData = await res.json();
            throw new Error(errData.message || "Lỗi khi lưu thành viên");
        }
        const imageCleanupWarning = res.headers.get('X-Image-Cleanup-Warning') === 'true';
        const sheetSyncWarning = res.headers.get('X-Sheet-Sync-Warning') === 'true';
        const sheetSyncPending = res.headers.get('X-Sheet-Sync-Pending') === 'true';

        // --- FIX: Cập nhật giao diện ngay lập tức bằng dữ liệu Server trả về ---
        const savedMember = await res.json();
        
        if (memberIdForSave) {
            // Nếu đang sửa: Tìm và thay thế thành viên cũ trong danh sách
            const index = allMembers.findIndex(m => String(m.id) === String(memberIdForSave));
            if (index !== -1) allMembers[index] = savedMember;
        } else {
            // Nếu thêm mới: Thêm vào danh sách
            allMembers.push(savedMember);
            if (savedMember.pid) {
                const linkedSpouse = allMembers.find(member =>
                    String(member.id) === String(savedMember.pid)
                );
                if (linkedSpouse) linkedSpouse.pid = savedMember.id;
            }
        }
        
        const savedFromBook = memberIdForSave &&
            String(bookEditingMemberId) === String(memberIdForSave);

        showToast(sheetSyncWarning
            ? 'Đã lưu vào database nhưng không thể đồng bộ đầy đủ lên Google Sheets. Hãy đồng bộ lên Sheets trước khi nạp lại từ Sheets.'
            : (imageCleanupWarning
                ? 'Đã lưu dữ liệu nhưng không thể xóa ảnh cũ trên Cloudinary.'
                : (sheetSyncPending
                    ? 'Đã lưu thành công; Google Sheets đang được đồng bộ ở nền.'
                    : (memberIdForSave ? "Cập nhật thành công!" : "Thêm thành viên thành công!"))),
        sheetSyncWarning || imageCleanupWarning ? 'error' : 'success');

        if (!memberIdForSave && afterSave === 'continue') {
            // Lưu ngữ cảnh gia đình trước khi làm sạch dữ liệu của thành viên vừa thêm.
            const parentContext = {
                fid: document.getElementById('m-fid')?.value || '',
                mid: document.getElementById('m-mid')?.value || '',
                generation: document.getElementById('m-generation')?.value || savedMember.generation || '',
                branch: document.getElementById('m-branch')?.value || savedMember.branch || ''
            };
            const memberForm = document.getElementById('member-form');
            memberForm?.reset();
            setMemberLocationCoordinates('', '');
            compressedAvatarBlob = null;

            // Khôi phục cha/mẹ để tiếp tục thêm anh chị em cùng gia đình.
            const father = parentContext.fid
                ? allMembers.find(member => String(member.id) === String(parentContext.fid))
                : null;
            const mother = parentContext.mid
                ? allMembers.find(member => String(member.id) === String(parentContext.mid))
                : null;

            const fatherIdInput = document.getElementById('m-fid');
            const fatherSearchInput = document.getElementById('m-fid-search');
            const motherIdInput = document.getElementById('m-mid');
            const motherSearchInput = document.getElementById('m-mid-search');

            if (fatherIdInput) fatherIdInput.value = father?.id || '';
            if (fatherSearchInput) fatherSearchInput.value = father?.full_name || '';
            if (motherIdInput) motherIdInput.value = mother?.id || '';
            if (motherSearchInput) motherSearchInput.value = mother?.full_name || '';

            const generationInput = document.getElementById('m-generation');
            if (generationInput) generationInput.value = parentContext.generation;

            const branchInput = document.getElementById('m-branch');
            if (branchInput) branchInput.value = parentContext.branch;

            // Tính lại thứ tự sau khi thành viên vừa lưu đã được thêm vào allMembers.
            const siblingIds = [parentContext.fid, parentContext.mid].filter(Boolean).map(String);
            const siblings = allMembers.filter(member =>
                (parentContext.fid && String(member.fid) === String(parentContext.fid)) ||
                (parentContext.mid && String(member.mid) === String(parentContext.mid)) ||
                (!parentContext.mid && !parentContext.fid && siblingIds.length === 0 &&
                    (String(member.id) === String(savedMember.id)))
            );
            const nextOrder = siblings.reduce((maxOrder, member) =>
                Math.max(maxOrder, Number.parseInt(member.order, 10) || 0), 0
            ) + 1;
            const orderInput = document.getElementById('m-order');
            if (orderInput) orderInput.value = String(nextOrder);

            const avatarPreview = document.getElementById('avatar-preview-img');
            const avatarPlaceholder = document.getElementById('avatar-placeholder-icon');
            if (avatarPreview) {
                avatarPreview.src = '';
                avatarPreview.style.display = 'none';
            }
            if (avatarPlaceholder) avatarPlaceholder.style.display = 'block';

            const title = document.getElementById('modal-title');
            if (title) {
                const parentName = father?.full_name || mother?.full_name;
                title.textContent = parentName
                    ? `Thêm con tiếp theo của ${parentName}`
                    : 'Thêm thành viên tiếp theo';
            }
            document.getElementById('m-name')?.focus();
        } else {
            closeModal();
        }

        // Defer potentially expensive redraws so saving feedback ends as soon as the server responds.
        window.setTimeout(async () => {
            try {
                renderData(allMembers);
                renderMemberDataTable();
                if (savedFromBook) await refreshBookTab();
            } catch (err) {
                console.error('Đã lưu thành viên nhưng không thể làm mới giao diện:', err);
                showToast('Đã lưu thành viên nhưng chưa thể cập nhật giao diện. Vui lòng tải lại trang.', 'error');
            }
        }, 0);

        // FIX: Không gọi loadMembers() ngay để tránh tải lại dữ liệu cũ do độ trễ của Server
        // Dữ liệu local (allMembers) đã được cập nhật chính xác ở trên.
    } catch (err) {
        console.error(err);
        alert("❌ Lỗi: " + err.message);
    } finally {
        memberMutationInFlight = false;
        saveButtons.forEach((button, index) => {
            if (button.isConnected) {
                button.disabled = false;
                button.textContent = originalSaveButtonTexts[index];
            }
        });
    }
}

// Xóa thành viên từ modal hoặc trực tiếp từ bảng dữ liệu.
async function deleteMember(memberId = currentEditingId) {
    if (memberMutationInFlight) return;
    const branchCode = getInputBranch();
    const isBranch = !!branchCode;
    const memberIdForDelete = memberId ?? currentEditingId;

    // Bảo vệ: Chỉ Admin hoặc Trưởng phái mới được xóa
    if (!isAdmin() && !isBranch) {
        alert('Bạn không có quyền xóa thành viên.');
        return;
    }
    if (!memberIdForDelete) return;

    const memberToDelete = allMembers.find(m => String(m.id) === String(memberIdForDelete));
    if (!memberToDelete) {
        alert("Không tìm thấy thành viên để xóa.");
        return;
    }

    // --- BỔ SUNG: Kiểm tra quyền xóa của Trưởng phái ---
    if (isBranch) {
        if (String(memberToDelete.branch) !== String(branchCode)) {
            alert(`Bạn chỉ có quyền xóa thành viên thuộc Phái ${branchCode}.`);
            return;
        }
    }

    memberMutationInFlight = true;
    const deleteButton = document.getElementById('btn-delete-member');
    if (deleteButton) {
        deleteButton.disabled = true;
        deleteButton.textContent = 'Đang xóa...';
    }

    try {
        const confirmDelete = confirm(`Bạn có chắc chắn muốn xóa thành viên "${memberToDelete.full_name}" không?\n\nHành động này không thể hoàn tác.`);
        if (!confirmDelete) return;

        const token = localStorage.getItem('token');
        const res = await fetch(`${API_URL}/api/members/${encodeURIComponent(memberIdForDelete)}`, {
            method: 'DELETE',
            headers: { 'Authorization': `Bearer ${token}` }
        });

        const data = await res.json();
        if (!res.ok) throw new Error(data.message || "Lỗi từ server");

        // --- FIX: Cập nhật danh sách local ngay lập tức ---
        allMembers = allMembers.filter(m => String(m.id) !== String(memberIdForDelete));
        localStorage.setItem('familyData', JSON.stringify(allMembers));
        renderData(allMembers);
        renderMemberDataTable();

        alert(`✅ ${data.message}`);
        closeModal();
        // loadMembers(); // Không tải lại để tránh độ trễ
    } catch (err) {
        console.error("Lỗi xóa thành viên:", err);
        alert(`❌ Lỗi: ${err.message}`);
    } finally {
        memberMutationInFlight = false;
        if (deleteButton?.isConnected) {
            deleteButton.disabled = false;
            deleteButton.innerHTML = '<i class="fas fa-trash"></i> Xóa';
        }
    }
}

// 6. Hàm đồng bộ Google Sheets
async function syncGoogleSheets() {
    if (!isAdmin()) {
        alert("Bạn không có quyền thực hiện chức năng này.");
        return;
    }

    const confirmSync = confirm("Hệ thống sẽ xóa dữ liệu cũ và nạp lại từ Google Sheets.");
    if (!confirmSync) return;

    const btn = document.getElementById('btn-sync-sheets');
    const originalText = btn ? btn.innerHTML : '';
    
    if (btn) {
        btn.disabled = true;
        btn.innerHTML = "⌛ Đang xử lý...";
        btn.style.backgroundColor = "#ccc";
    }

    try {
        const token = localStorage.getItem('token');
        const response = await fetch(`${API_URL}/api/import-sheets`, {
            method: 'POST',
            headers: { 
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${token}`
            }
        });
        const result = await response.json();

        if (response.ok) {
            alert("✅ Thành công: " + result.message);
            loadMembers(); // Tải lại cây gia phả
        } else {
            alert("❌ Lỗi: " + (result.message || response.statusText));
        }
    } catch (error) {
        console.error("Sync Error:", error);
        alert("❌ Lỗi kết nối đến Server!");
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.innerHTML = originalText;
            btn.style.backgroundColor = "#f39c12";
        }
    }
}

// 7. Hàm đồng bộ ngược lên Google Sheets (Sync Up)
async function syncToGoogleSheets() {
    if (!isAdmin()) {
        alert("Bạn không có quyền thực hiện chức năng này.");
        return;
    }

    const confirmSync = confirm("⚠️ CẢNH BÁO: Hành động này sẽ GHI ĐÈ toàn bộ dữ liệu trên file Google Sheet bằng dữ liệu hiện tại của phần mềm.\n\nBạn có chắc chắn muốn tiếp tục?");
    if (!confirmSync) return;

    const btn = document.querySelector('.settings-card[onclick="syncToGoogleSheets()"]');
    const originalContent = btn ? btn.innerHTML : '';
    
    if (btn) {
        btn.style.pointerEvents = 'none';
        btn.innerHTML = '<i class="fas fa-spinner fa-spin" style="color: #e74c3c;"></i><h3>Đang ghi...</h3><p>Vui lòng chờ</p>';
    }

    try {
        const token = localStorage.getItem('token');
        const response = await fetch(`${API_URL}/api/export-sheets`, {
            method: 'POST',
            headers: { 
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${token}`
            }
        });
        const result = await response.json();

        if (response.ok) {
            alert("✅ " + result.message);
        } else {
            alert("❌ Lỗi: " + (result.message || response.statusText));
        }
    } catch (error) {
        console.error("Sync Up Error:", error);
        alert("❌ Lỗi kết nối đến Server!");
    } finally {
        if (btn) {
            btn.style.pointerEvents = 'auto';
            btn.innerHTML = originalContent;
        }
    }
}

// --- Chức năng Bài Viết (Posts) ---
let currentPostId = null;

// Hàm khởi tạo form bài viết (chèn input file vào modal nếu chưa có)
function initPostForm() {
    const categorySelect = document.getElementById('post-category');
    if (categorySelect && !document.getElementById('post-image')) {
        const formGroup = document.createElement('div');
        formGroup.className = 'form-group';
        formGroup.style.marginTop = '15px';
        
        const label = document.createElement('label');
        label.innerText = 'Ảnh minh họa (Tùy chọn)';
        label.style.display = 'block';
        label.style.marginBottom = '5px';
        
        const input = document.createElement('input');
        input.type = 'file';
        input.id = 'post-image';
        input.accept = 'image/*';
        input.style.width = '100%';
        
        formGroup.appendChild(label);
        formGroup.appendChild(input);
        
        // Chèn vào sau ô chọn danh mục
        categorySelect.parentNode.parentNode.insertBefore(formGroup, categorySelect.parentNode.nextSibling);
    }
}

function renderPostsTab() {
    // Ẩn/hiện nút "Viết bài mới" dựa trên quyền
    const createPostBtn = document.getElementById('btn-create-post');
    if (createPostBtn) {
        if (isAdmin()) {
            createPostBtn.style.display = 'flex';
            createPostBtn.style.visibility = 'visible';
        } else {
            // Dùng setProperty với 'important' để chắc chắn ẩn, bất chấp CSS khác
            createPostBtn.style.setProperty('display', 'none', 'important');
            createPostBtn.style.visibility = 'hidden';
            createPostBtn.remove(); // Xóa hoàn toàn khỏi HTML
        }
    }

    // Chỉ cần load dữ liệu, HTML tĩnh đã có sẵn trong index.html
    loadPosts();
}

async function loadGenealogyDiagnostics() {
    const panel = document.getElementById('genealogy-diagnostics-panel');
    const results = document.getElementById('genealogy-diagnostics-results');
    if (!panel || !results) return;
    if (!isAdmin()) {
        showToast('Bạn không có quyền kiểm tra dữ liệu gia phả.', 'error');
        return;
    }

    panel.hidden = false;
    results.innerHTML = '<p>Đang kiểm tra dữ liệu...</p>';
    try {
        const res = await fetch(`${API_URL}/api/members/diagnostics`, {
            headers: getManagedUserAuthHeaders()
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.message || 'Không thể kiểm tra dữ liệu gia phả.');

        const { summary, issues } = data;
        const summaryHtml = `<p>Đã kiểm tra ${Number(summary.memberCount) || 0} thành viên: `
            + `${Number(summary.errorCount) || 0} lỗi, ${Number(summary.warningCount) || 0} cảnh báo.`
            + `${data.truncatedIssueCount ? ` Đang hiển thị ${issues.length} trên ${summary.issueCount} vấn đề.` : ''}</p>`;
        const issuesHtml = issues.length
            ? `<ul>${issues.map(issue => {
                const member = [issue.memberName, issue.memberId].filter(Boolean).join(' (');
                const memberLabel = member ? `${member}${issue.memberName && issue.memberId ? ')' : ''}: ` : '';
                return `<li><strong>${escapeManagedUserText(issue.severity === 'error' ? 'Lỗi' : 'Cảnh báo')}</strong> `
                    + `${escapeManagedUserText(memberLabel)}${escapeManagedUserText(issue.message)}</li>`;
            }).join('')}</ul>`
            : '<p>Dữ liệu không có vấn đề nào trong các quy tắc kiểm tra hiện tại.</p>';
        results.innerHTML = summaryHtml + issuesHtml;
    } catch (error) {
        console.error('Lỗi kiểm tra tính nhất quán gia phả:', error);
        results.innerHTML = `<p role="alert">Không thể kiểm tra dữ liệu: ${escapeManagedUserText(error.message)}</p>`;
    }
}

async function downloadGenealogyDiagnosticsCsv() {
    if (!isAdmin()) {
        showToast('Bạn không có quyền xuất báo cáo gia phả.', 'error');
        return;
    }

    try {
        const res = await fetch(`${API_URL}/api/members/diagnostics.csv`, {
            headers: getManagedUserAuthHeaders()
        });
        if (!res.ok) {
            let message = 'Không thể xuất báo cáo gia phả.';
            try {
                const data = await res.json();
                message = data.message || message;
            } catch (error) {
                console.warn('Không đọc được thông báo lỗi xuất báo cáo:', error);
            }
            throw new Error(message);
        }

        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = `genealogy-diagnostics-${new Date().toISOString().slice(0, 10)}.csv`;
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
        console.error('Lỗi xuất báo cáo gia phả:', error);
        showToast(error.message, 'error');
    }
}

function getPostsCacheKey() {
    const token = localStorage.getItem('token');
    const user = token ? parseJwt(token) : null;
    const userId = user?.id || user?.username || localStorage.getItem('userName') || 'unknown';
    const role = user?.role || localStorage.getItem('userRole') || 'viewer';
    return `posts-cards-v2:${userId}:${role}`;
}

function invalidatePostsCache() {
    postsLastLoadedAt = 0;
    postsLoadVersion++;
    postsLoadInFlight = false;
    postDetailsCache.clear();
    postSummariesById.clear();
    try {
        localStorage.removeItem(getPostsCacheKey());
    } catch (error) {
        console.warn('Không thể xóa cache bài viết:', error);
    }
}

function renderPostCards(posts, container) {
    postSummariesById = new Map(posts.map(post => [String(post._id), post]));
    if (posts.length === 0) {
        container.innerHTML = '<p style="text-align:center; color:#666;">Chưa có bài viết nào.</p>';
        return;
    }

    container.innerHTML = posts.map((post, index) => {
        const createdDateStr = new Date(post.created_at).toLocaleDateString('vi-VN');
        const updatedDate = new Date(post.updated_at || post.created_at);
        const createdDate = new Date(post.created_at);
        const updatedDateStr = updatedDate.toLocaleDateString('vi-VN');
        const wasEdited = (updatedDate.getTime() - createdDate.getTime()) > 60000;
        const pinnedIcon = post.is_pinned ? '<span class="pinned-icon">📌 Đã ghim</span>' : '';
        const catMap = { announcement: 'Thông báo', event: 'Sự kiện', news: 'Tin tức', guide: 'Hướng dẫn' };
        const catClass = `cat-${post.category}`;
        const isFeatured = index === 0 && post.is_pinned;
        const featuredClass = isFeatured ? 'featured' : '';
        const excerptLength = isFeatured ? 300 : 120;
        const content = String(post.content || '');
        const shortContent = content.length > excerptLength ? content.substring(0, excerptLength) + '...' : content;
        const imageSrc = post.image && /^https?:\/\/res\.cloudinary\.com\/[^/]+\/image\/upload\//i.test(post.image) && !/\/s--[^/]+--\//.test(post.image)
            ? post.image.replace('/image/upload/', '/image/upload/f_auto,q_auto,w_600,c_limit/')
            : post.image;
        const imageHtml = post.image
            ? `<div class="post-thumb"><img src="${imageSrc}" alt="${post.title}" loading="${index === 0 ? 'eager' : 'lazy'}" decoding="async"${index === 0 ? ' fetchpriority="high"' : ''} onerror="this.remove()"></div>`
            : '<div class="post-thumb post-thumb-placeholder" aria-hidden="true"><i class="fas fa-image"></i></div>';
        const actionsHtml = isAdmin() ? `
            <div class="post-actions">
                <button class="btn-edit" onclick="openEditPostModal('${post._id}')" title="Sửa"><i class="fas fa-edit"></i></button>
                <button class="btn-delete" onclick="deletePost('${post._id}')" title="Xóa"><i class="fas fa-trash"></i></button>
            </div>
        ` : '';

        return `
        <div class="post-card ${post.is_pinned ? 'pinned' : ''} ${featuredClass}">
            ${imageHtml}
            <div class="post-card-content">
                <div class="post-meta">
                    <span class="post-category ${catClass}">${catMap[post.category] || 'Tin tức'}</span>
                    <span><i class="far fa-clock"></i> ${createdDateStr}</span>
                    ${wasEdited ? `<span><i class="fas fa-pen"></i> ${updatedDateStr} (đã sửa)</span>` : ''}
                    ${pinnedIcon}
                </div>
                <div class="post-header">
                    <h3 class="post-title" style="margin:0; font-size:18px; font-weight: 700; color: #1f2937; line-height: 1.4;">${post.title}</h3>
                    ${actionsHtml}
                </div>
                <div class="post-excerpt" style="flex-grow:1; color:#4b5563; margin-bottom:20px; line-height: 1.6; font-size: 14px;">${shortContent}</div>
                <button onclick="openViewPostModal('${post._id}')" onpointerenter="prefetchPostDetails('${post._id}')" ontouchstart="prefetchPostDetails('${post._id}')" style="align-self:flex-start; background:none; border:none; color:#f97316; cursor:pointer; padding:0; font-weight:600; font-size: 14px; display: flex; align-items: center; gap: 5px;">
                    Đọc tiếp <i class="fas fa-arrow-right"></i>
                </button>
            </div>
        </div>`;
    }).join('');
}

async function loadPosts() {
    const container = document.getElementById('posts-list-container');
    if (!container) return;

    const cacheKey = getPostsCacheKey();
    if (postsRenderedCacheKey === cacheKey && postsLastLoadedAt && Date.now() - postsLastLoadedAt < 30_000) return;

    let hasCachedPosts = false;
    try {
        const cachedData = JSON.parse(localStorage.getItem(cacheKey) || 'null');
        if (Array.isArray(cachedData?.posts)) {
            if (postsRenderedCacheKey !== cacheKey) {
                renderPostCards(cachedData.posts, container);
                postsRenderedCacheKey = cacheKey;
            }
            hasCachedPosts = true;
            postsLastLoadedAt = Number(cachedData.savedAt) || 0;
            if (Date.now() - postsLastLoadedAt < 30_000) return;
        }
    } catch (error) {
        console.warn('Không thể đọc cache bài viết:', error);
    }

    if (postsLoadInFlight) return;
    const requestVersion = postsLoadVersion;
    postsLoadInFlight = true;
    try {
        const token = localStorage.getItem('token');
        const res = await fetch(`${API_URL}/api/posts`, {
            headers: { 'Authorization': `Bearer ${token}` }
        });
        const data = await res.json();

        if (data.success) {
            if (requestVersion !== postsLoadVersion || cacheKey !== getPostsCacheKey()) return;
            renderPostCards(data.posts, container);
            postsRenderedCacheKey = cacheKey;
            postsLastLoadedAt = Date.now();
            try {
                localStorage.setItem(cacheKey, JSON.stringify({ savedAt: postsLastLoadedAt, posts: data.posts }));
            } catch (error) {
                console.warn('Không thể lưu cache bài viết:', error);
            }
        } else {
            throw new Error(data.message || 'Server không tải được bài viết');
        }
    } catch (err) {
        if (requestVersion === postsLoadVersion) {
            console.error('Lỗi tải bài viết:', err);
            if (!hasCachedPosts) container.innerHTML = `<p style="color:red;">Lỗi tải bài viết: ${err.message}</p>`;
        }
    } finally {
        if (requestVersion === postsLoadVersion) postsLoadInFlight = false;
    }
}

const archiveCategoryLabels = {
    ancient_record: 'Gia phả, tư liệu cổ',
    decree: 'Sắc phong',
    photo: 'Ảnh',
    video: 'Video',
    document: 'Văn bản, tài liệu',
    other: 'Khác'
};

function populateArchiveMemberOptions(selectedId = '') {
    const select = document.getElementById('archive-member');
    if (!select) return;
    const members = [...allMembers].sort((a, b) =>
        String(a.full_name || '').localeCompare(String(b.full_name || ''), 'vi')
    );
    select.innerHTML = '<option value="">Không gắn với thành viên cụ thể</option>' + members.map(member =>
        `<option value="${escapeManagedUserText(member.id)}">${escapeManagedUserText(member.full_name)}${member.generation ? ` — đời ${escapeManagedUserText(member.generation)}` : ''}</option>`
    ).join('');
    select.value = String(selectedId || '');
}

function renderArchiveTab() {
    const createButton = document.getElementById('archive-create-button');
    const canManage = isAdmin() || Boolean(getInputBranch());
    if (createButton) createButton.style.display = canManage ? 'flex' : 'none';
    populateArchiveMemberOptions(document.getElementById('archive-member')?.value || '');
    const branchInput = document.getElementById('archive-branch');
    if (branchInput && getInputBranch() && !isAdmin()) {
        branchInput.value = getInputBranch();
        branchInput.readOnly = true;
    }

    const search = document.getElementById('archive-search');
    const categoryFilter = document.getElementById('archive-category-filter');
    if (search) search.oninput = renderArchiveItems;
    if (categoryFilter) categoryFilter.onchange = renderArchiveItems;
    loadArchiveItems();
}

async function loadArchiveItems() {
    const container = document.getElementById('archive-items');
    if (!container) return;
    container.innerHTML = '<p class="archive-state">Đang tải tư liệu...</p>';
    try {
        const response = await fetch(`${API_URL}/api/archive`, {
            headers: getManagedUserAuthHeaders()
        });
        const data = await response.json();
        if (!response.ok || !data.success) {
            throw new Error(data.message || 'Không thể tải kho tư liệu.');
        }
        archiveItems = Array.isArray(data.items) ? data.items : [];
        renderArchiveItems();
    } catch (error) {
        console.error('Lỗi tải kho tư liệu:', error);
        container.innerHTML = `<p class="archive-state" role="alert">${escapeManagedUserText(error.message)}</p>`;
    }
}

function renderArchiveItems() {
    const container = document.getElementById('archive-items');
    if (!container) return;
    const search = String(document.getElementById('archive-search')?.value || '').trim().toLocaleLowerCase('vi');
    const category = document.getElementById('archive-category-filter')?.value || '';
    const filteredItems = archiveItems.filter(item => {
        if (category && item.category !== category) return false;
        const member = allMembers.find(person => String(person.id) === String(item.member_id));
        const searchable = [
            item.title, item.description, item.period, item.generation,
            item.branch, item.file_name, member?.full_name
        ].join(' ').toLocaleLowerCase('vi');
        return !search || searchable.includes(search);
    });

    if (!filteredItems.length) {
        container.innerHTML = `<p class="archive-state">${archiveItems.length ? 'Không tìm thấy tư liệu phù hợp.' : 'Kho tư liệu chưa có nội dung. Hãy thêm những tài liệu lịch sử đầu tiên của dòng họ.'}</p>`;
        return;
    }

    const userBranch = getInputBranch();
    container.innerHTML = filteredItems.map(item => {
        const member = allMembers.find(person => String(person.id) === String(item.member_id));
        const canManageItem = isAdmin() || Boolean(userBranch && String(item.branch || '') === String(userBranch));
        const shortId = String(item.short_id || String(item._id || '').slice(-4)).toUpperCase();
        const fileUrl = escapeManagedUserText(item.file_url);
        const preview = String(item.file_type || '').startsWith('image/')
            ? `<a class="archive-preview" href="${fileUrl}" target="_blank" rel="noopener noreferrer"><img src="${fileUrl}" alt="${escapeManagedUserText(item.title)}" loading="lazy"></a>`
            : `<div class="archive-file-icon"><i class="fas ${item.file_type === 'application/pdf' ? 'fa-file-pdf' : item.file_type?.startsWith('video/') ? 'fa-file-video' : 'fa-file-alt'}" aria-hidden="true"></i></div>`;
        const metadata = [
            item.period && `Thời kỳ: ${escapeManagedUserText(item.period)}`,
            item.generation && `Đời: ${escapeManagedUserText(item.generation)}`,
            item.branch && `Chi/phái: ${escapeManagedUserText(item.branch)}`,
            member && `Thành viên: ${escapeManagedUserText(member.full_name)}`
        ].filter(Boolean);
        const sizeMb = (Number(item.file_size || 0) / (1024 * 1024)).toFixed(1);
        return `
            <article class="archive-card">
                ${preview}
                <div class="archive-card-content">
                    <div class="archive-card-meta">
                        <span>${escapeManagedUserText(archiveCategoryLabels[item.category] || archiveCategoryLabels.other)}</span>
                        <span>${new Date(item.created_at).toLocaleDateString('vi-VN')}</span>
                        <span>Mã tư liệu: ${escapeManagedUserText(shortId)}</span>
                    </div>
                    <h3>${escapeManagedUserText(item.title)}</h3>
                    ${metadata.length ? `<p class="archive-card-tags">${metadata.join(' · ')}</p>` : ''}
                    ${item.description ? `<p class="archive-card-description">${escapeManagedUserText(item.description)}</p>` : ''}
                    <p class="archive-file-name"><i class="fas fa-paperclip" aria-hidden="true"></i> ${escapeManagedUserText(item.file_name)} · ${sizeMb} MB</p>
                    <div class="archive-card-actions">
                        <a class="btn-control" href="${fileUrl}" target="_blank" rel="noopener noreferrer">Mở tư liệu</a>
                        ${canManageItem ? `
                            <button class="btn-control" type="button" onclick="editArchiveItem('${escapeManagedUserText(item._id)}')">Sửa</button>
                            <button class="btn-delete" type="button" onclick="deleteArchiveItem('${escapeManagedUserText(item._id)}')">Xóa</button>
                        ` : ''}
                    </div>
                </div>
            </article>
        `;
    }).join('');
}

function toggleArchiveForm() {
    if (!isAdmin() && !getInputBranch()) {
        showToast('Bạn không có quyền thêm tư liệu.', 'error');
        return;
    }
    if (currentArchiveItemId) cancelArchiveEdit();
    const form = document.getElementById('archive-form');
    if (!form) return;
    const opening = form.hidden;
    form.hidden = !opening;
    if (opening) {
        currentArchiveItemId = null;
        form.reset();
        document.getElementById('archive-form-title').textContent = 'Thêm tư liệu mới';
        document.getElementById('archive-save-button').textContent = 'Lưu tư liệu';
        document.getElementById('archive-file').required = true;
        document.getElementById('archive-file-help').textContent = 'JPG, PNG, WEBP, PDF, MP4 hoặc MOV; tối đa 25 MB.';
        populateArchiveMemberOptions();
        const branchInput = document.getElementById('archive-branch');
        if (getInputBranch() && !isAdmin()) {
            branchInput.value = getInputBranch();
            branchInput.readOnly = true;
        } else {
            branchInput.readOnly = false;
        }
        form.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
}

function cancelArchiveEdit() {
    const form = document.getElementById('archive-form');
    if (!form) return;
    form.reset();
    form.hidden = true;
    currentArchiveItemId = null;
    document.getElementById('archive-form-title').textContent = 'Thêm tư liệu mới';
    document.getElementById('archive-save-button').textContent = 'Lưu tư liệu';
    document.getElementById('archive-file').required = true;
}

function editArchiveItem(id) {
    const item = archiveItems.find(record => String(record._id) === String(id));
    if (!item) {
        showToast('Không tìm thấy tư liệu cần sửa.', 'error');
        return;
    }
    if (!isAdmin() && String(item.branch || '') !== String(getInputBranch() || '')) {
        showToast('Bạn không có quyền sửa tư liệu này.', 'error');
        return;
    }
    currentArchiveItemId = String(item._id);
    const form = document.getElementById('archive-form');
    form.hidden = false;
    document.getElementById('archive-form-title').textContent = 'Cập nhật tư liệu';
    document.getElementById('archive-save-button').textContent = 'Lưu thay đổi';
    document.getElementById('archive-title').value = item.title || '';
    document.getElementById('archive-category').value = item.category || 'other';
    document.getElementById('archive-period').value = item.period || '';
    document.getElementById('archive-generation').value = item.generation || '';
    document.getElementById('archive-branch').value = item.branch || '';
    document.getElementById('archive-branch').readOnly = Boolean(getInputBranch() && !isAdmin());
    document.getElementById('archive-description').value = item.description || '';
    document.getElementById('archive-file').value = '';
    document.getElementById('archive-file').required = false;
    document.getElementById('archive-file-help').textContent = `Tệp hiện tại: ${item.file_name}. Chọn tệp mới nếu muốn thay thế.`;
    populateArchiveMemberOptions(item.member_id);
    form.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

async function saveArchiveItem(event) {
    event.preventDefault();
    if (archiveMutationInFlight) return;
    const form = document.getElementById('archive-form');
    const file = document.getElementById('archive-file').files[0];
    if (!currentArchiveItemId && !file) {
        showToast('Vui lòng chọn tệp tư liệu.', 'error');
        return;
    }
    archiveMutationInFlight = true;
    const saveButton = document.getElementById('archive-save-button');
    const originalText = saveButton.textContent;
    saveButton.disabled = true;
    saveButton.textContent = 'Đang tải lên...';
    const body = new FormData();
    for (const field of ['title', 'category', 'period', 'generation', 'branch', 'member_id', 'description']) {
        body.append(field, form.elements[field].value);
    }
    if (file) body.append('file', file);

    try {
        const response = await fetch(`${API_URL}/api/archive${currentArchiveItemId ? `/${encodeURIComponent(currentArchiveItemId)}` : ''}`, {
            method: currentArchiveItemId ? 'PUT' : 'POST',
            headers: getManagedUserAuthHeaders(),
            body
        });
        const data = await response.json();
        if (!response.ok || !data.success) throw new Error(data.message || 'Không thể lưu tư liệu.');
        showToast(currentArchiveItemId ? 'Đã cập nhật tư liệu.' : 'Đã thêm tư liệu.');
        cancelArchiveEdit();
        await loadArchiveItems();
    } catch (error) {
        console.error('Lỗi lưu tư liệu dòng họ:', error);
        showToast(error.message || 'Không thể lưu tư liệu.', 'error');
    } finally {
        archiveMutationInFlight = false;
        saveButton.disabled = false;
        saveButton.textContent = originalText;
    }
}

async function deleteArchiveItem(id) {
    const item = archiveItems.find(record => String(record._id) === String(id));
    if (!item || !confirm(`Xóa tư liệu "${item.title}"? Tệp đã lưu cũng sẽ bị xóa.`)) return;
    try {
        const response = await fetch(`${API_URL}/api/archive/${encodeURIComponent(id)}`, {
            method: 'DELETE',
            headers: getManagedUserAuthHeaders()
        });
        const data = await response.json();
        if (!response.ok || !data.success) throw new Error(data.message || 'Không thể xóa tư liệu.');
        archiveItems = archiveItems.filter(record => String(record._id) !== String(id));
        renderArchiveItems();
        showToast('Đã xóa tư liệu.');
    } catch (error) {
        console.error('Lỗi xóa tư liệu dòng họ:', error);
        showToast(error.message || 'Không thể xóa tư liệu.', 'error');
    }
}

function showPostEditorModal() {
    const modal = document.getElementById('post-modal');
    if (!modal) return;
    // Dùng flex để căn giữa theo viewport và đặt nổi trên sidebar.
    modal.style.display = 'flex';
    modal.style.alignItems = 'center';
    modal.style.justifyContent = 'center';
    modal.style.zIndex = '20000';
}

function openCreatePostModal() {
    currentPostId = null;
    document.getElementById('post-modal-title').innerText = 'Viết bài mới';
    document.getElementById('post-title').value = '';
    document.getElementById('post-content').value = '';
    document.getElementById('post-category').value = 'announcement';
    document.getElementById('post-pinned').checked = false;
    if(document.getElementById('post-image')) document.getElementById('post-image').value = ''; // Reset file input
    
    showPostEditorModal();
}

function closePostModal() {
    document.getElementById('post-modal').style.display = 'none';
    currentPostId = null;
}

async function openEditPostModal(id) {
    const token = localStorage.getItem('token');
    try {
        const res = await fetch(`${API_URL}/api/posts/${id}`, { headers: { 'Authorization': `Bearer ${token}` } });
        const data = await res.json();
        if (data.success) {
            const post = data.post;
            currentPostId = post._id;
            
            document.getElementById('post-modal-title').innerText = 'Sửa bài viết';
            document.getElementById('post-title').value = post.title;
            document.getElementById('post-content').value = post.content;
            document.getElementById('post-category').value = post.category;
            document.getElementById('post-pinned').checked = post.is_pinned;
            if(document.getElementById('post-image')) document.getElementById('post-image').value = ''; // Reset file input
            
            showPostEditorModal();
        } else {
            alert(data.message);
        }
    } catch (err) {
        console.error(err);
        alert('Lỗi tải thông tin bài viết');
    }
}

async function savePost() {
    if (postMutationInFlight) return;
    postMutationInFlight = true;
    const saveButton = document.querySelector('#post-modal .modal-footer .btn-save');
    const originalSaveButtonText = saveButton?.textContent;
    if (saveButton) {
        saveButton.disabled = true;
        saveButton.textContent = 'Đang lưu...';
    }

    const title = document.getElementById('post-title').value;
    const content = document.getElementById('post-content').value;
    const category = document.getElementById('post-category').value;
    const is_pinned = document.getElementById('post-pinned').checked;
    const imageInput = document.getElementById('post-image');

    const method = currentPostId ? 'PUT' : 'POST';
    const url = currentPostId ? `${API_URL}/api/posts/${currentPostId}` : `${API_URL}/api/posts`;
    const token = localStorage.getItem('token');

    let body;
    let headers = { 'Authorization': `Bearer ${token}` };
    const formData = new FormData();
    formData.append('title', title);
    formData.append('category', category);
    formData.append('is_pinned', String(is_pinned));
    let uploadContent = content;
    const inlineImagePattern = /data:image\/([a-zA-Z0-9.+-]+);base64,([A-Za-z0-9+/]+={0,2})/g;
    const inlineImages = [];
    uploadContent = uploadContent.replace(inlineImagePattern, (dataUrl, mimeSubtype, base64) => {
        const index = inlineImages.length;
        const binary = atob(base64);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
        const mimeType = 'image/' + mimeSubtype.toLowerCase();
        const extension = mimeSubtype.toLowerCase().replace(/[^a-z0-9]/g, '') || 'jpg';
        inlineImages.push({ blob: new Blob([bytes], { type: mimeType }), filename: 'post-content-image-' + index + '.' + extension });
        return '__POST_IMAGE_UPLOAD_' + index + '__';
    });
    formData.append('content', uploadContent);
    if (imageInput && imageInput.files[0]) {
        try {
            const compressedPostBlob = await compressImage(imageInput.files[0], 800, 0.8, false);
            formData.append('image', compressedPostBlob, 'post-image.jpg');
        } catch (e) { formData.append('image', imageInput.files[0]); }
    }
    inlineImages.forEach(item => formData.append('contentImages', item.blob, item.filename));
    body = formData;

    try {
        const res = await fetch(url, {
            method: method,
            headers: headers,
            body: body
        });
        const data = await res.json();
        if (data.success) {
            showToast('✅ Lưu bài viết thành công!');
            closePostModal();
            invalidatePostsCache();
            loadPosts();
        } else {
            alert('❌ Lỗi: ' + data.message);
            showToast('❌ Lỗi: ' + data.message, 'error');
        }
    } catch (err) {
        alert('❌ Lỗi kết nối: ' + err.message);
        showToast('❌ Lỗi kết nối: ' + err.message, 'error');
    } finally {
        postMutationInFlight = false;
        if (saveButton?.isConnected) {
            saveButton.disabled = false;
            saveButton.textContent = originalSaveButtonText;
        }
    }
}

async function deletePost(id) {
    const postId = String(id);
    if (postDeletionsInFlight.has(postId)) return;
    postDeletionsInFlight.add(postId);

    try {
        if (!confirm('Bạn có chắc chắn muốn xóa bài viết này?')) return;

        const token = localStorage.getItem('token');
        const res = await fetch(`${API_URL}/api/posts/${id}`, {
            method: 'DELETE',
            headers: { 'Authorization': `Bearer ${token}` }
        });
        const data = await res.json();
        if (data.success) {
            invalidatePostsCache();
            loadPosts();
        } else {
            alert('❌ ' + data.message);
        }
    } catch (err) {
        alert('❌ Lỗi: ' + err.message);
    } finally {
        postDeletionsInFlight.delete(postId);
    }
}

const managedUserRoles = [
    { value: 'viewer', label: 'Người xem' },
    { value: 'admin', label: 'Quản trị viên' },
    { value: 'owner', label: 'Chủ sở hữu' }
];

const managedInputBranches = [
    { value: '', label: 'Chỉ xem' },
    { value: '1', label: 'Nhập liệu Phái 1' },
    { value: '2', label: 'Nhập liệu Phái 2' },
    { value: '3', label: 'Nhập liệu Phái 3' },
    { value: '4', label: 'Nhập liệu Phái 4' }
];

function getInputBranchDisplayName(branch) {
    const branchNames = {
        '1': 'Quản trị Phái Nhất',
        '2': 'Quản trị Phái Nhì',
        '3': 'Quản trị Phái Ba',
        '4': 'Quản trị Phái 4'
    };
    return branchNames[String(branch)] || 'Người xem';
}

function toggleCreateUserInputBranch() {
    const form = document.getElementById('managed-user-form');
    if (!form) return;

    const branchSelect = form.elements.inputBranch;
    const isFullAdmin = form.elements.role.value === 'admin' || form.elements.role.value === 'owner';
    branchSelect.disabled = isFullAdmin;
    branchSelect.options[0].textContent = isFullAdmin ? 'Không áp dụng (toàn quyền)' : 'Chỉ xem';
    if (isFullAdmin) branchSelect.value = '';
}

function toggleManagedUserCreateForm() {
    const form = document.getElementById('managed-user-form');
    const trigger = document.getElementById('managed-user-create-toggle');
    if (!form || !trigger) return;

    form.hidden = !form.hidden;
    trigger.setAttribute('aria-expanded', String(!form.hidden));
}

function escapeManagedUserText(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, character => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
    })[character]);
}

function getManagedUserToken() {
    const storedToken = localStorage.getItem('token') || localStorage.getItem('authToken') || '';
    const token = storedToken.trim().replace(/^(?:Bearer\s+)+/i, '').trim();
    if (token && token !== storedToken) localStorage.setItem('token', token);
    return token;
}

function getManagedUserAuthHeaders() {
    const token = getManagedUserToken();
    if (!token) throw new Error('Không tìm thấy phiên đăng nhập. Vui lòng đăng nhập lại.');

    return {
        Authorization: `Bearer ${token}`
    };
}

function showGeneratedManagedPassword(username, password) {
    const result = document.getElementById('managed-user-generated-password');
    if (!result) return;

    result.innerHTML = `
        <strong>Mật khẩu mới cho ${escapeManagedUserText(username)}:</strong>
        <code>${escapeManagedUserText(password)}</code>
        <button type="button" class="btn-save" data-copy-generated-password>Chép mật khẩu</button>
        <button type="button" class="btn-delete" data-dismiss-generated-password>Đóng</button>
        <p>Hãy lưu và gửi mật khẩu cho người dùng. Mật khẩu này chỉ hiển thị lần này.</p>
    `;
    result.hidden = false;
    result.querySelector('[data-copy-generated-password]').addEventListener('click', async () => {
        try {
            await navigator.clipboard.writeText(password);
            showToast('Đã chép mật khẩu.');
        } catch (error) {
            showToast('Không thể chép mật khẩu. Vui lòng chọn và sao chép thủ công.', 'error');
        }
    });
    result.querySelector('[data-dismiss-generated-password]').addEventListener('click', () => {
        result.replaceChildren();
        result.hidden = true;
    });
}

function toggleManagedUsersCard() {
    if (!isAdmin()) return;

    const panel = document.getElementById('managed-users-panel');
    const trigger = document.getElementById('managed-users-toggle');
    if (!panel || !trigger) return;

    const isExpanded = trigger.getAttribute('aria-expanded') === 'true';
    trigger.setAttribute('aria-expanded', String(!isExpanded));
    panel.hidden = isExpanded;

    if (!isExpanded) { loadManagedUsers(); loadClanMembers(); loadClanInvitations(); }
}



async function loadClanMembers() {
    const container = document.getElementById('clan-membership-list');
    const clanId = localStorage.getItem('activeClanId') || parseJwt(getManagedUserToken())?.clanId;
    if (!container || !clanId) return;
    container.innerHTML = '<p>Đang tải thành viên…</p>';
    try {
        const response = await fetch(`${API_URL}/api/platform/clans/${encodeURIComponent(clanId)}/memberships`, { headers: getManagedUserAuthHeaders() });
        const data = await response.json();
        if (!response.ok || !data.success) throw new Error(data.message || 'Không thể tải thành viên.');
        const memberships = Array.isArray(data.memberships) ? data.memberships : [];
        container.innerHTML = memberships.map(item => {
            const userId = item.userId?._id || item.userId;
            const email = item.userId?.email || item.userId?.username || 'Tài khoản';
            const isOwner = item.role === 'clan_owner';
            return `<div class="member-row" style="display:flex;justify-content:space-between;gap:12px;align-items:center;flex-wrap:wrap">
                <span><strong>${escapeManagedUserText(email)}</strong> · ${isOwner ? 'Chủ dòng họ' : item.role === 'editor' ? 'Biên tập viên' : 'Người xem'} · ${item.status === 'active' ? 'Đang hoạt động' : 'Tạm khóa'}</span>
                ${isOwner ? '' : `<span style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">
                    <select data-clan-member-role="${escapeManagedUserText(userId)}"><option value="viewer" ${item.role === 'viewer' ? 'selected' : ''}>Người xem</option><option value="editor" ${item.role === 'editor' ? 'selected' : ''}>Biên tập viên</option></select>
                    <button type="button" class="btn-save" data-save-clan-member="${escapeManagedUserText(userId)}">Lưu vai trò</button>
                    <button type="button" class="btn-save" data-toggle-clan-member="${escapeManagedUserText(userId)}" data-status="${item.status}">${item.status === 'active' ? 'Tạm khóa' : 'Khôi phục'}</button>
                    <button type="button" class="btn-delete" data-remove-clan-member="${escapeManagedUserText(userId)}">Gỡ</button>
                </span>`}
            </div>`;
        }).join('') || '<p>Chưa có thành viên được cấp quyền.</p>';
        container.querySelectorAll('[data-save-clan-member]').forEach(button => button.addEventListener('click', async () => {
            const userId = button.dataset.saveClanMember, role = container.querySelector(`[data-clan-member-role="${userId}"]`).value;
            button.disabled = true;
            try { const response = await fetch(`${API_URL}/api/platform/clans/${encodeURIComponent(clanId)}/memberships/${encodeURIComponent(userId)}`, { method: 'PATCH', headers: { ...getManagedUserAuthHeaders(), 'Content-Type': 'application/json' }, body: JSON.stringify({ role }) }); const body = await response.json(); if (!response.ok || !body.success) throw new Error(body.message || 'Không thể cập nhật vai trò.'); showToast(body.message); await loadClanMembers(); }
            catch (error) { showToast(error.message, 'error'); button.disabled = false; }
        }));
        container.querySelectorAll('[data-toggle-clan-member]').forEach(button => button.addEventListener('click', async () => {
            const status = button.dataset.status === 'active' ? 'suspended' : 'active', userId = button.dataset.toggleClanMember; button.disabled = true;
            try { const response = await fetch(`${API_URL}/api/platform/clans/${encodeURIComponent(clanId)}/memberships/${encodeURIComponent(userId)}`, { method: 'PATCH', headers: { ...getManagedUserAuthHeaders(), 'Content-Type': 'application/json' }, body: JSON.stringify({ status }) }); const body = await response.json(); if (!response.ok || !body.success) throw new Error(body.message || 'Không thể đổi trạng thái.'); showToast(body.message); await loadClanMembers(); }
            catch (error) { showToast(error.message, 'error'); button.disabled = false; }
        }));
        container.querySelectorAll('[data-remove-clan-member]').forEach(button => button.addEventListener('click', async () => {
            const userId = button.dataset.removeClanMember; if (!confirm('Gỡ tài khoản này khỏi dòng họ?')) return; button.disabled = true;
            try { const response = await fetch(`${API_URL}/api/platform/clans/${encodeURIComponent(clanId)}/memberships/${encodeURIComponent(userId)}`, { method: 'DELETE', headers: getManagedUserAuthHeaders() }); const body = await response.json(); if (!response.ok || !body.success) throw new Error(body.message || 'Không thể gỡ thành viên.'); showToast(body.message); await loadClanMembers(); }
            catch (error) { showToast(error.message, 'error'); button.disabled = false; }
        }));
    } catch (error) { container.innerHTML = `<p style="color:#dc2626">${escapeManagedUserText(error.message)}</p>`; }
}

async function loadClanInvitations() {
    const container = document.getElementById('clan-invitations-list');
    const clanId = localStorage.getItem('activeClanId') || parseJwt(getManagedUserToken())?.clanId;
    if (!container || !clanId) return;
    container.innerHTML = '<p>Đang tải lời mời…</p>';
    try {
        const response = await fetch(`${API_URL}/api/platform/clans/${encodeURIComponent(clanId)}/invitations`, { headers: getManagedUserAuthHeaders() });
        const data = await response.json();
        if (!response.ok || !data.success) throw new Error(data.message || 'Không thể tải lời mời.');
        const labels = { pending: 'Đang chờ', accepted: 'Đã chấp nhận', revoked: 'Đã thu hồi', expired: 'Hết hạn' };
        const invitations = Array.isArray(data.invitations) ? data.invitations : [];
        container.innerHTML = '<h4>Lời mời đã gửi</h4>' + (invitations.length ? invitations.map(inv => `
            <div class="member-row" style="display:flex;justify-content:space-between;gap:12px;align-items:center;flex-wrap:wrap">
                <span><strong>${escapeManagedUserText(inv.email)}</strong> · ${inv.role === 'editor' ? 'Biên tập viên' : 'Người xem'} · ${labels[inv.status] || escapeManagedUserText(inv.status)} · Hết hạn: ${new Date(inv.expiresAt).toLocaleDateString('vi-VN')}</span>
                ${inv.status === 'pending' ? `<button type="button" class="btn-delete" data-revoke-clan-invitation="${escapeManagedUserText(inv._id)}">Thu hồi</button><button type="button" class="btn-save" data-resend-clan-invitation="${escapeManagedUserText(inv._id)}" data-email="${escapeManagedUserText(inv.email)}" data-role="${escapeManagedUserText(inv.role)}" data-branch="${escapeManagedUserText(inv.inputBranch || '')}">Gửi lại</button>` : ''}
            </div>`).join('') : '<p>Chưa có lời mời nào.</p>');
        container.querySelectorAll('[data-revoke-clan-invitation]').forEach(button => button.addEventListener('click', async () => {
            if (!confirm('Thu hồi lời mời này?')) return;
            button.disabled = true;
            try {
                const result = await fetch(`${API_URL}/api/platform/clans/${encodeURIComponent(clanId)}/invitations/${encodeURIComponent(button.dataset.revokeClanInvitation)}`, { method: 'DELETE', headers: getManagedUserAuthHeaders() });
                const body = await result.json();
                if (!result.ok || !body.success) throw new Error(body.message || 'Không thể thu hồi lời mời.');
                showToast(body.message || 'Đã thu hồi lời mời.'); await loadClanInvitations();
            } catch (error) { showToast(error.message, 'error'); button.disabled = false; }
        }));
        container.querySelectorAll('[data-resend-clan-invitation]').forEach(button => button.addEventListener('click', async () => {
            button.disabled = true;
            try {
                const result = await fetch(`${API_URL}/api/platform/clans/${encodeURIComponent(clanId)}/invitations`, {
                    method: 'POST', headers: { ...getManagedUserAuthHeaders(), 'Content-Type': 'application/json' },
                    body: JSON.stringify({ email: button.dataset.email, role: button.dataset.role, inputBranch: button.dataset.branch })
                });
                const body = await result.json();
                if (!result.ok || !body.success) throw new Error(body.message || 'Không thể gửi lại lời mời.');
                showToast('Đã gửi lại lời mời tới ' + button.dataset.email); await loadClanInvitations();
            } catch (error) { showToast(error.message, 'error'); button.disabled = false; }
        }));
    } catch (error) {
        container.innerHTML = `<p style="color:#dc2626">${escapeManagedUserText(error.message)}</p>`;
    }
}

async function sendClanInvitation() {
    const form = document.getElementById('clan-invitation-form');
    const clanId = localStorage.getItem('activeClanId') || parseJwt(getManagedUserToken())?.clanId;
    if (!form || !clanId) return showToast('Không xác định được dòng họ đang mở.', 'error');
    const button = form.querySelector('button[type="submit"]');
    button.disabled = true;
    try {
        const response = await fetch(`${API_URL}/api/platform/clans/${encodeURIComponent(clanId)}/invitations`, {
            method: 'POST', headers: { ...getManagedUserAuthHeaders(), 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: form.elements.email.value, role: form.elements.role.value, inputBranch: form.elements.inputBranch.value })
        });
        const data = await response.json();
        if (!response.ok || !data.success) throw new Error(data.message || 'Không thể gửi lời mời.');
        showToast(data.message || 'Đã gửi lời mời qua email.'); form.reset(); await loadClanInvitations();
    } catch (error) { showToast(error.message, 'error'); }
    finally { button.disabled = false; }
}

async function loadManagedUsers() {
    const container = document.getElementById('managed-users-list');
    if (!container) return;

    container.innerHTML = '<p>Đang tải danh sách tài khoản...</p>';
    try {
        const token = getManagedUserToken();
        if (!token) throw new Error('Không tìm thấy phiên đăng nhập. Vui lòng đăng nhập lại.');

        const response = await fetch(`${API_URL}/api/auth/users`, {
            headers: getManagedUserAuthHeaders()
        });
        const data = await response.json();
        if (!response.ok || !data.success) {
            throw new Error(data.message || 'Không thể tải danh sách tài khoản.');
        }

        const currentUserId = parseJwt(getManagedUserToken())?.id;
        const roles = isOwner()
            ? managedUserRoles
            : managedUserRoles.filter(role => role.value !== 'admin' && role.value !== 'owner');
        const inputBranches = managedInputBranches;
        const users = Array.isArray(data.users) ? data.users : [];

        if (!users.length) {
            container.innerHTML = '<p>Chưa có tài khoản nào.</p>';
            return;
        }

        container.innerHTML = `
            <div style="overflow-x:auto;">
                <table style="width:100%; border-collapse:collapse; min-width:960px;">
                    <thead>
                        <tr>
                            <th style="text-align:left; padding:10px; border-bottom:1px solid #ddd;">Tên đăng nhập</th>
                            <th style="text-align:left; padding:10px; border-bottom:1px solid #ddd;">Vai trò</th>
                            <th style="text-align:left; padding:10px; border-bottom:1px solid #ddd;">Quyền nhập liệu</th>
                            <th style="text-align:left; padding:10px; border-bottom:1px solid #ddd;">Quyền xem gia phả</th>
                            <th style="text-align:left; padding:10px; border-bottom:1px solid #ddd;">Đổi mật khẩu (nếu cần)</th>
                            <th style="padding:10px; border-bottom:1px solid #ddd;">Thao tác</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${users.map(user => {
                            const role = user.role || 'viewer';
                            const isPrivileged = (role === 'admin' || role === 'owner') && !isOwner();
                            const isSelf = currentUserId && String(user._id) === String(currentUserId);
                            const accessApproved = role === 'admin' || role === 'owner' || user.accessApproved === true;
                            const roleLabel = managedUserRoles.find(option => option.value === role)?.label || role;
                            const options = roles.map(option =>
                                `<option value="${option.value}" ${role === option.value ? 'selected' : ''}>${option.label}</option>`
                            );
                            const branchOptions = inputBranches.map((option, index) => {
                                const label = index === 0 && (role === 'admin' || role === 'owner')
                                    ? 'Không áp dụng (toàn quyền)'
                                    : option.label;
                                return `<option value="${option.value}" ${String(user.inputBranch || '') === option.value ? 'selected' : ''}>${label}</option>`;
                            });
                            return `
                                <tr>
                                    <td style="padding:10px; border-bottom:1px solid #eee;">
                                        ${escapeManagedUserText(user.username)}
                                        ${user.inputBranch ? `<small style="display:block; color:#6b7280;">${escapeManagedUserText(getInputBranchDisplayName(user.inputBranch))}</small>` : ''}
                                    </td>
                                    <td style="padding:10px; border-bottom:1px solid #eee;">
                                        ${isPrivileged || isSelf
                                            ? `<span>${escapeManagedUserText(roleLabel)}</span>`
                                            : `<select data-user-role="${escapeManagedUserText(user._id)}">${options.join('')}</select>`}
                                    </td>
                                    <td style="padding:10px; border-bottom:1px solid #eee;">
                                        <select data-user-input-branch="${escapeManagedUserText(user._id)}" ${isPrivileged || isSelf || role === 'admin' || role === 'owner' ? 'disabled' : ''}>
                                            ${branchOptions.join('')}
                                        </select>
                                    </td>
                                    <td style="padding:10px; border-bottom:1px solid #eee;">
                                        <span style="color:${accessApproved ? '#15803d' : '#b91c1c'};font-weight:600;">
                                            ${accessApproved ? 'Đã cấp quyền' : 'Chưa được duyệt'}
                                        </span>
                                        ${role !== 'admin' && role !== 'owner' ? `
                                            <button type="button" class="btn-save" data-toggle-user-access="${escapeManagedUserText(user._id)}"
                                                data-access-approved="${accessApproved}" ${isSelf ? 'disabled' : ''}>
                                                ${accessApproved ? 'Thu hồi' : 'Cấp quyền'}
                                            </button>
                                        ` : ''}
                                    </td>
                                    <td style="padding:10px; border-bottom:1px solid #eee;">
                                        <input type="password" data-user-password="${escapeManagedUserText(user._id)}" minlength="6" autocomplete="new-password" placeholder="Tối thiểu 6 ký tự; để trống nếu giữ nguyên" ${isPrivileged ? 'disabled' : ''}>
                                    </td>
                                    <td style="padding:10px; border-bottom:1px solid #eee; white-space:nowrap;">
                                        <button type="button" class="btn-save" data-save-user="${escapeManagedUserText(user._id)}" ${isPrivileged ? 'disabled' : ''}>Lưu</button>
                                        <button type="button" class="btn-save" data-reset-user-password="${escapeManagedUserText(user._id)}" ${isPrivileged ? 'disabled' : ''}>Tạo mật khẩu mới</button>
                                        <button type="button" class="btn-delete" data-delete-user="${escapeManagedUserText(user._id)}" ${isSelf ? 'disabled' : ''}>Xóa</button>
                                    </td>
                                </tr>
                            `;
                        }).join('')}
                    </tbody>
                </table>
            </div>
        `;

        container.querySelectorAll('[data-save-user]').forEach(button => {
            button.addEventListener('click', () => updateManagedUser(button.dataset.saveUser));
        });
        container.querySelectorAll('[data-toggle-user-access]').forEach(button => {
            button.addEventListener('click', () => updateManagedUserAccess(
                button.dataset.toggleUserAccess,
                button.dataset.accessApproved !== 'true'
            ));
        });
        container.querySelectorAll('[data-user-role]').forEach(select => {
            select.addEventListener('change', () => {
                const branchSelect = Array.from(container.querySelectorAll('[data-user-input-branch]'))
                    .find(input => input.dataset.userInputBranch === select.dataset.userRole);
                if (branchSelect && isOwner()) {
                    branchSelect.disabled = select.value === 'admin' || select.value === 'owner';
                    branchSelect.options[0].textContent = branchSelect.disabled
                        ? 'Không áp dụng (toàn quyền)'
                        : 'Chỉ xem';
                    if (branchSelect.disabled) branchSelect.value = '';
                }
            });
        });
        container.querySelectorAll('[data-delete-user]').forEach(button => {
            button.addEventListener('click', () => deleteManagedUser(button.dataset.deleteUser));
        });
        container.querySelectorAll('[data-reset-user-password]').forEach(button => {
            button.addEventListener('click', () => resetManagedUserPassword(button.dataset.resetUserPassword));
        });
    } catch (error) {
        container.innerHTML = `<p style="color:#dc2626;">${escapeManagedUserText(error.message)}</p>`;
    }
}

async function updateManagedUserAccess(userId, accessApproved) {
    const action = accessApproved ? 'cấp quyền xem gia phả cho' : 'thu hồi quyền xem gia phả của';
    const username = Array.from(document.querySelectorAll('[data-toggle-user-access]'))
        .find(button => button.dataset.toggleUserAccess === userId)
        ?.closest('tr')?.querySelector('td')?.textContent?.trim() || 'tài khoản này';
    if (!confirm(`Bạn có chắc muốn ${action} ${username}?`)) return;

    try {
        const response = await fetch(`${API_URL}/api/auth/users/${encodeURIComponent(userId)}`, {
            method: 'PUT',
            headers: {
                ...getManagedUserAuthHeaders(),
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({ accessApproved })
        });
        const data = await response.json();
        if (!response.ok || !data.success) {
            throw new Error(data.message || 'Không thể cập nhật quyền xem.');
        }
        showToast(data.message || 'Đã cập nhật quyền xem gia phả.');
        await loadManagedUsers();
    } catch (error) {
        showToast(error.message, 'error');
    }
}

async function createManagedUser() {
    const form = document.getElementById('managed-user-form');
    if (!form) return;

    const username = form.elements.username.value.trim();
    const role = form.elements.role.value;
    const inputBranch = form.elements.inputBranch.value;
    if (!username) {
        alert('Vui lòng nhập tên đăng nhập.');
        return;
    }

    try {
        if (!getManagedUserToken()) throw new Error('Không tìm thấy phiên đăng nhập. Vui lòng đăng nhập lại.');

        const response = await fetch(`${API_URL}/api/auth/users`, {
            method: 'POST',
            headers: {
                ...getManagedUserAuthHeaders(),
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({ username, role, inputBranch })
        });
        const data = await response.json();
        if (!response.ok || !data.success) throw new Error(data.message || 'Không thể tạo tài khoản.');

        form.reset();
        form.hidden = true;
        document.getElementById('managed-user-create-toggle')?.setAttribute('aria-expanded', 'false');
        showToast(data.message || 'Tạo tài khoản thành công!');
        if (data.generatedPassword) {
            showGeneratedManagedPassword(username, data.generatedPassword);
        }
        await loadManagedUsers();
    } catch (error) {
        showToast(error.message, 'error');
    }
}

async function resetManagedUserPassword(userId) {
    const container = document.getElementById('managed-users-list');
    const button = Array.from(container.querySelectorAll('[data-reset-user-password]'))
        .find(item => item.dataset.resetUserPassword === userId);
    const username = button?.closest('tr')?.querySelector('td')?.textContent?.trim() || 'tài khoản';
    if (!confirm(`Tạo mật khẩu mới cho ${username}? Mật khẩu hiện tại sẽ không còn dùng được.`)) return;

    try {
        if (!getManagedUserToken()) throw new Error('Không tìm thấy phiên đăng nhập. Vui lòng đăng nhập lại.');

        const response = await fetch(`${API_URL}/api/auth/users/${encodeURIComponent(userId)}/password`, {
            method: 'POST',
            headers: {
                ...getManagedUserAuthHeaders(),
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({})
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || !data.success) {
            const message = data.message || 'Không thể tạo mật khẩu mới.';
            throw new Error(`HTTP ${response.status}: ${message}`);
        }

        showGeneratedManagedPassword(username, data.generatedPassword);
        showToast(data.message || 'Đã tạo mật khẩu mới.');
    } catch (error) {
        showToast(error.message, 'error');
    }
}

async function updateManagedUser(userId) {
    const container = document.getElementById('managed-users-list');
    const role = Array.from(container.querySelectorAll('[data-user-role]'))
        .find(input => input.dataset.userRole === userId)?.value;
    const inputBranch = Array.from(container.querySelectorAll('[data-user-input-branch]'))
        .find(input => input.dataset.userInputBranch === userId)?.value;
    const password = Array.from(container.querySelectorAll('[data-user-password]'))
        .find(input => input.dataset.userPassword === userId)?.value || '';
    if (password && password.trim().length < 6) {
        showToast('Mật khẩu phải có ít nhất 6 ký tự.', 'error');
        return;
    }

    try {
        if (!getManagedUserToken()) throw new Error('Không tìm thấy phiên đăng nhập. Vui lòng đăng nhập lại.');

        const response = await fetch(`${API_URL}/api/auth/users/${encodeURIComponent(userId)}`, {
            method: 'PUT',
            headers: {
                ...getManagedUserAuthHeaders(),
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({ role, inputBranch, password })
        });
        const data = await response.json();
        if (!response.ok || !data.success) throw new Error(data.message || 'Không thể cập nhật tài khoản.');

        showToast(data.message || 'Cập nhật tài khoản thành công!');
        await loadManagedUsers();
    } catch (error) {
        showToast(error.message, 'error');
    }
}

async function deleteManagedUser(userId) {
    if (!confirm('Bạn có chắc chắn muốn xóa tài khoản này?')) return;

    try {
        if (!getManagedUserToken()) throw new Error('Không tìm thấy phiên đăng nhập. Vui lòng đăng nhập lại.');

        const response = await fetch(`${API_URL}/api/auth/users/${encodeURIComponent(userId)}`, {
            method: 'DELETE',
            headers: { ...getManagedUserAuthHeaders() }
        });
        const data = await response.json();
        if (!response.ok || !data.success) {
            const message = data.message || 'Không thể xóa tài khoản.';
            throw new Error(`HTTP ${response.status}: ${message}`);
        }

        showToast(data.message || 'Đã xóa tài khoản.');
        await loadManagedUsers();
    } catch (error) {
        showToast(error.message, 'error');
    }
}

async function requestClanBookContent(method = 'GET', content) {
    const response = await fetch(`${API_URL}/api/clan-book-content`, {
        method,
        cache: 'no-store',
        headers: {
            Authorization: `Bearer ${localStorage.getItem('token')}`,
            ...(method === 'PUT' ? { 'Content-Type': 'application/json' } : {})
        },
        ...(method === 'PUT' ? { body: JSON.stringify(content) } : {})
    });
    const data = await response.json();
    if (!response.ok || !data.success) {
        throw new Error(data.message || `Không thể tải nội dung sổ gia phả (HTTP ${response.status}).`);
    }
    return data;
}

function toggleClanBookContentSettings() {
    const panel = document.getElementById('clan-book-content-settings-panel');
    const button = document.getElementById('clan-book-content-settings-toggle');
    if (!panel || !button || !isAdmin()) return;

    panel.hidden = !panel.hidden;
    button.setAttribute('aria-expanded', String(!panel.hidden));
    if (!panel.hidden) renderClanBookContentSettings(panel);
}

function renderClanBookContentSettings(panel) {
    if (!isAdmin()) return;
    if (!panel || panel.querySelector('#clan-book-content-form')) return;

    panel.innerHTML = `
        <section class="tree-section clan-book-content-section" aria-labelledby="clan-book-content-title">
            <header class="clan-book-content-header">
                <div>
                    <h2 id="clan-book-content-title">Nội dung sổ gia phả</h2>
                    <p>Thông tin được lưu cố định trong cơ sở dữ liệu và tự động dùng khi xuất PDF.</p>
                </div>
                <span id="clan-book-content-updated" role="status" aria-live="polite">Đang tải nội dung...</span>
            </header>
            <form id="clan-book-content-form">
                <div class="clan-book-content-grid">
                    <label class="clan-book-content-field clan-book-content-field-wide">
                        Lời nói đầu
                        <textarea name="preface" data-clan-book-field maxlength="6000" rows="5"></textarea>
                    </label>
                    <label class="clan-book-content-field clan-book-content-field-wide">
                        Phả ký / Lịch sử dòng họ
                        <textarea name="history" data-clan-book-field maxlength="12000" rows="7"></textarea>
                    </label>
                    <label class="clan-book-content-field clan-book-content-field-wide">
                        Ngoại phả
                        <textarea name="ngoai_pha" data-clan-book-field maxlength="12000" rows="5"></textarea>
                    </label>
                    <label class="clan-book-content-field clan-book-content-field-wide">
                        Phụ khảo
                        <textarea name="phu_khao" data-clan-book-field maxlength="12000" rows="5"></textarea>
                    </label>
                    <label class="clan-book-content-field">Tên dòng họ
                        <input name="family_name" data-clan-book-field maxlength="100">
                    </label>
                    <label class="clan-book-content-field">Nguyên quán
                        <input name="origin_place" data-clan-book-field maxlength="200">
                    </label>
                    <label class="clan-book-content-field">Nhà thờ họ
                        <input name="ancestral_hall" data-clan-book-field maxlength="200">
                    </label>
                    <label class="clan-book-content-field">Ngày giỗ tổ
                        <input name="ancestor_anniversary" data-clan-book-field maxlength="100">
                    </label>
                    <label class="clan-book-content-field">Trưởng họ
                        <input name="chief_name" data-clan-book-field maxlength="160">
                    </label>
                    <label class="clan-book-content-field">Ban biên soạn
                        <input name="compilers" data-clan-book-field maxlength="500">
                    </label>
                    <label class="clan-book-content-field">Năm biên soạn
                        <input name="compiled_year" data-clan-book-field maxlength="12">
                    </label>
                </div>
                <div class="clan-book-content-actions">
                    <button class="btn-add" type="submit">Lưu nội dung</button>
                    <span id="clan-book-content-save-status" role="status" aria-live="polite"></span>
                </div>
            </form>
        </section>`;

    const form = panel.querySelector('#clan-book-content-form');
    const updatedStatus = panel.querySelector('#clan-book-content-updated');
    const saveStatus = panel.querySelector('#clan-book-content-save-status');
    const fields = Array.from(form.querySelectorAll('[data-clan-book-field]'));
    const fillForm = content => {
        fields.forEach(field => {
            field.value = typeof content[field.name] === 'string' ? content[field.name] : '';
        });
        updatedStatus.textContent = content.updated_at
            ? `Cập nhật lần cuối: ${new Date(content.updated_at).toLocaleString('vi-VN')}${content.updated_by ? ` bởi ${content.updated_by}` : ''}`
            : 'Chưa có nội dung được lưu.';
    };

    requestClanBookContent()
        .then(data => fillForm(data.content))
        .catch(error => {
            console.error('Không thể tải nội dung sổ gia phả:', error);
            updatedStatus.textContent = error.message;
            updatedStatus.classList.add('is-error');
        });

    form.addEventListener('submit', async event => {
        event.preventDefault();
        const submitButton = form.querySelector('[type="submit"]');
        submitButton.disabled = true;
        saveStatus.textContent = 'Đang lưu...';
        saveStatus.classList.remove('is-error');

        try {
            const content = Object.fromEntries(fields.map(field => [field.name, field.value]));
            const data = await requestClanBookContent('PUT', content);
            fillForm(data.content);
            saveStatus.textContent = data.message || 'Đã lưu nội dung.';
            showToast(data.message || 'Đã lưu nội dung sổ gia phả.');
        } catch (error) {
            console.error('Không thể lưu nội dung sổ gia phả:', error);
            saveStatus.textContent = error.message;
            saveStatus.classList.add('is-error');
            showToast(error.message, 'error');
        } finally {
            submitButton.disabled = false;
        }
    });
}

function renderSettingsTab() {
    const wrapper = document.getElementById('settings-content-wrapper');
    if (!wrapper) return;
    
    // Xóa class grid mặc định của wrapper để có thể bố trí tự do (Grid + Hướng dẫn)
    wrapper.classList.remove('settings-grid');
    
    wrapper.innerHTML = `
        <!-- PHẦN TRÊN: CÔNG CỤ & THÔNG TIN (NGANG - 4 CỘT) -->
        <div class="settings-section">
            <h3 class="settings-section-title">Công cụ & Thông tin</h3>
            <div class="settings-row">
                ${isAdmin() ? `
                    <div class="settings-card" onclick="syncGoogleSheets()">
                        <i class="fas fa-cloud-download-alt" style="color: #3498db;"></i>
                        <h3>Nạp từ Google Sheet</h3>
                        <p>Nạp dữ liệu từ Sheet vào web.</p>
                    </div>
                    <div class="settings-card" onclick="syncToGoogleSheets()">
                        <i class="fas fa-cloud-upload-alt" style="color: #e74c3c;"></i>
                        <h3>Sao lưu lên Google Sheet</h3>
                        <p>Lưu dữ liệu từ web lên Sheet.</p>
                    </div>
                ` : ''}
                ${isAdmin() ? `
                    <div class="settings-card" onclick="openImportModal()">
                        <i class="fas fa-file-csv" style="color: #27ae60;"></i>
                        <h3>Nhập File CSV</h3>
                        <p>Thêm/Cập nhật từ CSV.</p>
                    </div>
                ` : ''}
                ${isAdmin() ? `
                    <div class="settings-card" onclick="exportToCSV()">
                        <i class="fas fa-file-export" style="color: #f39c12;"></i>
                        <h3>Xuất File CSV</h3>
                        <p>Tải dữ liệu hiện tại.</p>
                    </div>
                    <div class="settings-card" onclick="importGedcomFile()">
                        <i class="fas fa-file-import" style="color: #16a34a;"></i>
                        <h3>Nhập File GEDCOM</h3>
                        <p>Nhập tối đa 5.000 thành viên vào dòng họ đang chọn.</p>
                    </div>
                    <div class="settings-card" onclick="exportToGEDCOM()">
                        <i class="fas fa-project-diagram" style="color: #8e44ad;"></i>
                        <h3>Xuất File GEDCOM</h3>
                        <p>Chuẩn MyHeritage.</p>
                    </div>
                    <button class="settings-card settings-card-toggle" type="button" onclick="loadGenealogyDiagnostics()">
                        <i class="fas fa-stethoscope" style="color: #0f766e;" aria-hidden="true"></i>
                        <h3>Kiểm tra dữ liệu gia phả</h3>
                        <p>Phát hiện liên kết thiếu hoặc không nhất quán.</p>
                    </button>
                ` : ''}
                ${isAdmin() ? `
                    <button id="clan-book-content-settings-toggle" class="settings-card settings-card-toggle" type="button" aria-expanded="false" aria-controls="clan-book-content-settings-panel" onclick="toggleClanBookContentSettings()">
                        <i class="bi bi-journal-text" style="color: #7a2230;" aria-hidden="true"></i>
                        <h3>Nội dung sổ gia phả</h3>
                        <p>Chỉnh sửa lời nói đầu, phả ký và thông tin dòng họ.</p>
                    </button>
                    <button id="managed-users-toggle" class="settings-card settings-card-toggle" type="button" aria-expanded="false" aria-controls="managed-users-panel" onclick="toggleManagedUsersCard()">
                        <i class="fas fa-users-cog" style="color: #4b5563;" aria-hidden="true"></i>
                        <h3>Quản lý Tài khoản</h3>
                        <p>Thêm tài khoản và phân quyền nhập liệu.</p>
                    </button>
                ` : ''}
            </div>
        </div>

        ${isAdmin() ? `
            <section id="clan-book-content-settings-panel" class="managed-users-card" aria-label="Nội dung sổ gia phả" hidden></section>
            <section id="genealogy-diagnostics-panel" class="managed-users-card" aria-labelledby="genealogy-diagnostics-title" hidden>
                <div class="managed-users-card-header">
                    <i class="fas fa-stethoscope" aria-hidden="true"></i>
                    <div>
                        <h3 id="genealogy-diagnostics-title">Kiểm tra tính nhất quán gia phả</h3>
                        <p>Báo cáo chỉ đọc; không tự thay đổi dữ liệu thành viên.</p>
                    </div>
                    <button class="btn-add genealogy-diagnostics-download" type="button" onclick="downloadGenealogyDiagnosticsCsv()">Tải báo cáo CSV đầy đủ</button>
                </div>
                <div id="genealogy-diagnostics-results" role="status" aria-live="polite"></div>
            </section>
            <section id="managed-users-panel" class="managed-users-card" aria-labelledby="managed-users-title" hidden>
                <div class="managed-users-card-header">
                    <i class="fas fa-users-cog" aria-hidden="true"></i>
                    <div>
                        <h3 id="managed-users-title">Quản lý tài khoản & quyền nhập liệu</h3>
                        <p>Tạo tài khoản, phân quyền xem hoặc nhập liệu theo từng chi phái, và cập nhật mật khẩu.</p>
                        <p>Tài khoản cũ chưa được duyệt sẽ không xem được gia phả; hãy cấp quyền cho đúng người.</p>
                    </div>
                </div>
                <button id="managed-user-create-toggle" class="btn-add managed-user-create-toggle" type="button" aria-expanded="false" aria-controls="managed-user-form" onclick="toggleManagedUserCreateForm()">Tạo tài khoản mới</button>
                <form id="managed-user-form" class="managed-user-form" onsubmit="event.preventDefault(); createManagedUser();" hidden>
                    <input name="username" type="text" required autocomplete="off" placeholder="Tên đăng nhập" aria-label="Tên đăng nhập">
                    <p class="managed-user-password-note">Hệ thống sẽ tự tạo mật khẩu gồm 6 chữ số ngẫu nhiên và chỉ hiển thị một lần sau khi tạo tài khoản.</p>
                    <select name="role" aria-label="Vai trò" onchange="toggleCreateUserInputBranch()">
                        ${managedUserRoles
                            .filter(role => isOwner() || (role.value !== 'admin' && role.value !== 'owner'))
                            .map(role => `<option value="${role.value}">${role.label}</option>`)
                            .join('')}
                    </select>
                    <select name="inputBranch" aria-label="Quyền nhập liệu">
                        ${managedInputBranches.map(branch => `<option value="${branch.value}">${branch.label}</option>`).join('')}
                    </select>
                    <button class="btn-add" type="submit">Tạo tài khoản</button>
                </form>
                <div id="managed-user-generated-password" class="managed-user-generated-password" role="status" hidden></div>
                <div id="managed-users-list" class="managed-users-list"></div>
                ${isOwner() ? `
                <div class="managed-users-card-header" style="margin-top:22px"><div><h3>Thành viên đã tham gia</h3><p>Thay đổi vai trò, tạm khóa, khôi phục hoặc gỡ quyền truy cập.</p></div></div>
                <div id="clan-membership-list" class="managed-users-list"></div>
                <div class="managed-users-card-header" style="margin-top:22px">
                    <div><h3>Mời thành viên qua email</h3><p>Gửi lời mời cho cả người chưa từng đăng nhập. Người nhận đăng nhập Google đúng email và tự xác nhận.</p></div>
                </div>
                <form id="clan-invitation-form" class="managed-user-form" onsubmit="event.preventDefault(); sendClanInvitation();">
                    <input name="email" type="email" required placeholder="Email người được mời" aria-label="Email người được mời">
                    <select name="role" aria-label="Vai trò"><option value="viewer">Người xem</option><option value="editor">Biên tập viên</option></select>
                    <select name="inputBranch" aria-label="Phạm vi chi phái"><option value="">Toàn dòng họ</option><option value="1">Chi 1</option><option value="2">Chi 2</option><option value="3">Chi 3</option><option value="4">Chi 4</option></select>
                    <button class="btn-add" type="submit">Gửi lời mời</button>
                </form>
                <div id="clan-invitations-list" class="managed-users-list"></div>
                ` : ''}
            </section>
        ` : ''}

        <!-- PHẦN DƯỚI: HƯỚNG DẪN CHI TIẾT (DỌC) -->
        <div class="settings-section" style="margin-top: 40px; border-top: 1px solid var(--gray-200); padding-top: 30px;">
            <h3 class="settings-section-title">Hướng dẫn sử dụng chi tiết</h3>
            <article class="guide-card">
            <div class="settings-col guide-card-body">
                
                <details class="guide-details" open>
                    <summary class="guide-summary">
                        <i class="fas fa-tachometer-alt"></i>
                        <h3>1. Bảng điều khiển (Dashboard)</h3>
                    </summary>
                    <div class="guide-body">
                        <p>Đây là màn hình tổng quan, cung cấp các thông tin nhanh về gia phả.</p>
                        <ul>
                            <li><strong>Thẻ thống kê:</strong> Hiển thị các con số chính: Tổng thành viên, số Nam/Nữ, và tổng số Thế hệ.</li>
                            <li><strong>Biểu đồ tròn:</strong>
                                <ul>
                                    <li><em>Thành phần Gia tộc:</em> Tỷ lệ giữa thành viên huyết thống (con cháu) và thành viên dâu/rể.</li>
                                    <li><em>Tình trạng sinh tử:</em> Tỷ lệ giữa thành viên còn sống và đã mất.</li>
                                </ul>
                            </li>
                            <li><strong>Danh sách phân bổ:</strong>
                                <ul>
                                    <li><em>Theo Thế hệ:</em> Liệt kê số lượng thành viên trong từng đời.</li>
                                    <li><em>Theo Phái/Chi:</em> Liệt kê số lượng thành viên thuộc từng phái (Phái Nhất, Phái Nhì...).</li>
                                </ul>
                            </li>
                            <li><strong>Sự kiện sắp tới:</strong> Tự động nhắc sinh nhật theo dương lịch và ngày giỗ theo âm lịch (hiển thị ngày dương tương ứng) trong vòng 30 ngày tới.</li>
                            <li><strong>Hoạt động gần đây (Admin):</strong> Ghi lại lịch sử các thao tác quan trọng như thêm, sửa, xóa thành viên hoặc bài viết, giúp quản trị viên theo dõi các thay đổi. Admin có thể xóa lịch sử này.</li>
                        </ul>
                    </div>
                </details>

                <details class="guide-details" open>
                    <summary class="guide-summary">
                        <i class="fas fa-sitemap"></i>
                        <h3>2. Cây Gia Phả</h3>
                    </summary>
                    <div class="guide-body">
                        <p>Công cụ trực quan để khám phá các mối quan hệ trong dòng họ.</p>
                        <ul>
                            <li><strong>Thao tác cơ bản:</strong>
                                <ul>
                                    <li><strong>Di chuyển:</strong> Nhấn và giữ chuột trái, sau đó kéo để di chuyển cây.</li>
                                    <li><strong>Phóng to/Thu nhỏ:</strong> Sử dụng con lăn chuột (scroll) để zoom.</li>
                                </ul>
                            </li>
                            <li><strong>Chú giải màu sắc:</strong>
                                <ul>
                                    <li><span style="color:#38bdf8">■ Thẻ xanh dương:</span> Thành viên nam.</li>
                                    <li><span style="color:#ec4899">■ Thẻ hồng:</span> Thành viên nữ.</li>
                                    <li><span style="color:#9ca3af">■ Thẻ xám:</span> Thành viên đã mất.</li>
                                    <li><strong>Đường nối đỏ:</strong> Biểu thị quan hệ vợ/chồng.</li>
                                    <li><strong>Đường nối xám:</strong> Biểu thị quan hệ cha/mẹ - con.</li>
                                </ul>
                            </li>
                            <li><strong>Tương tác với thành viên:</strong>
                                <ul>
                                    <li><strong>Xem chi tiết:</strong> Nhấn chuột 1 lần vào thẻ của thành viên để xem thông tin chi tiết. Admin sẽ có thêm nút "Sửa" trong form này.</li>
                                    <li><strong>Sửa nhanh (Admin):</strong> Nhấn đúp chuột (double-click) vào thẻ của thành viên để mở ngay form chỉnh sửa.</li>
                                </ul>
                            </li>
                            <li><strong>Thanh công cụ:</strong>
                                <ul>
                                    <li><strong>Tìm kiếm:</strong> Gõ tên thành viên để tìm và tự động zoom tới vị trí của họ trên cây.</li>
                                    <li><strong>Lọc theo đời:</strong> Chọn một đời để hiển thị các đời trước đó cùng với đời con kế tiếp, giúp có thể cuộn xem toàn bộ phần gia phả phía trên.</li>
                                    <li><strong>Đặt lại:</strong> Đưa cây về trạng thái xem mặc định, zoom vào cụ tổ.</li>
                                    <li><strong>Xuất PDF:</strong> Tải toàn bộ cây thành nhiều trang A2 ngang, có phần chồng lấn 20 mm. Khi ghép, hãy in đúng kích thước 100%, căn theo phần sơ đồ trùng nhau rồi cắt bỏ lề; không ghép sát mép giấy.</li>
                                </ul>
                            </li>
                        </ul>
                    </div>
                </details>
                
                <details class="guide-details" open>
                    <summary class="guide-summary">
                        <i class="fas fa-users"></i>
                        <h3>3. Danh sách Thành viên</h3>
                    </summary>
                    <div class="guide-body">
                        <p>Hiển thị toàn bộ thành viên dưới dạng danh sách thẻ, được sắp xếp theo thứ tự gia phả.</p>
                        <ul>
                            <li><strong>Sắp xếp:</strong> Danh sách được tự động sắp xếp theo Đời, sau đó theo thứ tự con cái trong gia đình, đảm bảo tính logic của gia phả.</li>
                            <li><strong>Tìm kiếm & Lọc:</strong>
                                <ul>
                                    <li><strong>Tìm kiếm nhanh:</strong> Gõ tên vào ô tìm kiếm để lọc danh sách.</li>
                                    <li><strong>Lọc theo loại:</strong> Chọn "Huyết thống" để chỉ xem con cháu, hoặc "Dâu/Rể" để xem các thành viên dâu rể.</li>
                                    <li><strong>Tìm kiếm Nâng cao:</strong> Cho phép lọc kết hợp nhiều điều kiện như Tên, Đời, Phái, Giới tính, Tình trạng, Nghề nghiệp, Địa chỉ.</li>
                                </ul>
                            </li>
                            <li><strong>Xuất PDF:</strong> Nhấn nút "Xuất PDF" để tải danh sách thành viên đang được hiển thị (sau khi đã lọc) về máy.</li>
                            <li><strong>Thêm/Sửa (Admin):</strong>
                                <ul>
                                    <li><strong>Thêm mới:</strong> Nhấn nút "Thêm thành viên". Form hỗ trợ tìm kiếm thông minh để liên kết Cha/Mẹ/Vợ/Chồng.</li>
                                    <li><strong>Sửa:</strong> Nhấn vào thẻ thành viên bất kỳ để mở form chỉnh sửa.</li>
                                </ul>
                            </li>
                        </ul>
                    </div>
                </details>

                <details class="guide-details" open>
                    <summary class="guide-summary">
                        <i class="fas fa-book-open"></i>
                        <h3>4. Sổ Gia Phả Điện Tử</h3>
                    </summary>
                    <div class="guide-body">
                        <p>Phiên bản số hóa của cuốn gia phả truyền thống.</p>
                        <ul>
                            <li><strong>Giao diện:</strong> Mô phỏng sách thật với hiệu ứng lật trang mượt mà.</li>
                            <li><strong>Nội dung:</strong> Tự động biên soạn dựa trên dữ liệu đã nhập. Mỗi trang trình bày thông tin của một chủ hộ (Trưởng nam/Thứ nam) cùng vợ và danh sách con cái sinh hạ.</li>
                            <li><strong>Trình bày:</strong> Văn phong trang trọng, cổ điển, phù hợp với văn hóa dòng họ.</li>
                            <li><strong>Thiết bị:</strong> Tối ưu hiển thị cho cả máy tính (xem 2 trang) và điện thoại (xem 1 trang).</li>
                        </ul>
                    </div>
                </details>

                <details class="guide-details" open>
                    <summary class="guide-summary">
                        <i class="fas fa-newspaper"></i>
                        <h3>5. Tin tức & Sự kiện</h3>
                    </summary>
                    <div class="guide-body">
                        <p>Kênh thông tin chính thức của dòng họ.</p>
                        <ul>
                            <li><strong>Xem bài viết:</strong> Tất cả thành viên có thể đọc các bài viết đã đăng. Nhấn "Đọc tiếp" để xem toàn bộ nội dung.</li>
                            <li><strong>Quản trị (Admin):</strong>
                                <ul>
                                    <li><strong>Viết bài mới:</strong> Soạn thảo tiêu đề, nội dung, chọn danh mục (Thông báo, Sự kiện, Tin tức) và đính kèm ảnh minh họa.</li>
                                    <li><strong>Ghim bài:</strong> Tích vào ô "Ghim bài viết" để đưa bài viết quan trọng lên đầu danh sách.</li>
                                    <li><strong>Sửa/Xóa:</strong> Admin có thể chỉnh sửa hoặc xóa bất kỳ bài viết nào.</li>
                                </ul>
                            </li>
                        </ul>
                    </div>
                </details>

                <details class="guide-details" open>
                    <summary class="guide-summary">
                        <i class="fas fa-project-diagram"></i>
                        <h3>6. Phả hệ - Tra cứu quan hệ</h3>
                    </summary>
                    <div class="guide-body">
                        <p>Dùng mục <strong>Phả hệ</strong> để tìm mối liên hệ giữa hai thành viên theo dữ liệu gia đình đã ghi nhận.</p>
                        <ul>
                            <li>Gõ tên hoặc chọn thành viên thứ nhất và thứ hai từ danh sách gợi ý, sau đó nhấn <strong>Tra cứu</strong>. Có thể đổi vị trí hai người bằng nút đổi chỗ.</li>
                            <li>Kết quả có thể hiển thị tổ tiên chung và các thế hệ trung gian theo dòng cha đã ghi nhận.</li>
                            <li>Nếu thiếu liên kết cha mẹ hoặc dữ liệu chưa đầy đủ, kết quả có thể chưa phản ánh hết quan hệ thực tế. Hãy kiểm tra hồ sơ trước khi kết luận hai người không có quan hệ.</li>
                        </ul>
                    </div>
                </details>

                <details class="guide-details" open>
                    <summary class="guide-summary">
                        <i class="fas fa-landmark"></i>
                        <h3>7. Kho tư liệu</h3>
                    </summary>
                    <div class="guide-body">
                        <p>Dùng tab <strong>Tư liệu</strong> để tra cứu tài liệu lịch sử và tư liệu liên quan đến dòng họ.</p>
                        <ul>
                            <li>Tìm theo tên, thời kỳ, chi phái hoặc nhân vật; có thể lọc theo loại tư liệu.</li>
                            <li>Mỗi tư liệu có thể kèm mô tả hoặc nguồn, thời kỳ, đời, chi/phái và thành viên liên quan.</li>
                            <li>Admin/Owner và tài khoản được giao quản lý phái có thể thêm, sửa hoặc xóa tư liệu trong phạm vi được cấp. Tệp hỗ trợ gồm JPG, PNG, WEBP, PDF, MP4 và MOV; tối đa 25 MB mỗi tệp.</li>
                        </ul>
                    </div>
                </details>

                <details class="guide-details" open>
                    <summary class="guide-summary">
                        <i class="fas fa-user-plus"></i>
                        <h3>8. Đóng góp gia phả</h3>
                    </summary>
                    <div class="guide-body">
                        <p>Thành viên có thể gửi đề nghị cập nhật thông tin gia phả để quản trị viên xem xét.</p>
                        <ul>
                            <li>Nhấn <strong>Gửi đề nghị</strong>, ghi rõ nội dung cần cập nhật và cung cấp thông tin giúp xác minh.</li>
                            <li>Gửi đề nghị không tự thay đổi hồ sơ gia phả. Quản trị viên cần xem xét trước khi cập nhật dữ liệu chính thức.</li>
                            <li>Với thông tin của một thành viên cụ thể, kiểm tra kỹ họ tên và mối quan hệ để tránh nhầm hồ sơ.</li>
                        </ul>
                    </div>
                </details>

                <details class="guide-details" open>
                    <summary class="guide-summary">
                        <i class="fas fa-print"></i>
                        <h3>9. In Phả đồ</h3>
                    </summary>
                    <div class="guide-body">
                        <p>Dùng tab <strong>In Phả đồ</strong> để mở tùy chọn xuất phả đồ truyền thống.</p>
                        <ul>
                            <li>Chọn phạm vi in tất cả, theo phái hoặc theo đời; chọn kiểu poster và tùy chỉnh nội dung hiển thị, viền, nền, họa tiết.</li>
                            <li>Chọn <strong>Kiểm tra bố cục</strong>, xem các cảnh báo rồi chọn <strong>Xuất PDF</strong>.</li>
                            <li>Kiểm tra tỷ lệ và khổ trang trong trình xem PDF trước khi in.</li>
                        </ul>
                    </div>
                </details>

                <details class="guide-details" open>
                    <summary class="guide-summary">
                        <i class="fas fa-cogs"></i>
                        <h3>10. Cài đặt & Dữ liệu</h3>
                    </summary>
                    <div class="guide-body">
                        <p>Các công cụ quản lý dữ liệu và tài khoản chỉ hiển thị cho Admin/Owner.</p>
                        <ul>
                            <li><strong>Nhập File CSV:</strong> Thêm mới hoặc cập nhật thành viên theo mã <code>id</code>; thành viên không có trong file sẽ không bị xóa. Nên xuất bản sao lưu trước khi nhập.</li>
                            <li><strong>Xuất File CSV:</strong> Tải dữ liệu thành viên hiện tại về máy. File có thể chứa thông tin cá nhân; hãy lưu và chia sẻ cẩn thận.</li>
                            <li><strong>Xuất File GEDCOM:</strong> Tải gia phả ở định dạng GEDCOM để dùng với phần mềm tương thích. Đối chiếu dữ liệu sau khi nhập vào phần mềm khác vì cách hỗ trợ trường thông tin có thể khác nhau.</li>
                            <li><strong>Nạp từ Google Sheet:</strong> Thay thế danh sách thành viên trên website bằng dữ liệu từ Sheet, không phải thao tác hợp nhất. Hãy xác nhận đúng nguồn và sao lưu trước khi nạp.</li>
                            <li><strong>Sao lưu lên Google Sheet:</strong> Ghi dữ liệu hiện tại từ website lên Sheet và có thể ghi đè nội dung ở đó. Kiểm tra đúng tệp đích trước khi xác nhận.</li>
                            <li><strong>Kiểm tra dữ liệu gia phả:</strong> Xem báo cáo lỗi và cảnh báo về liên kết hoặc thông tin không nhất quán; báo cáo chỉ đọc, không tự sửa dữ liệu. Có thể tải báo cáo đầy đủ dạng CSV.</li>
                            <li><strong>Quản lý Tài khoản:</strong> Tạo tài khoản, phân quyền xem hoặc nhập liệu theo phái, cập nhật quyền và đặt lại mật khẩu. Mật khẩu mới chỉ hiển thị một lần; hãy gửi riêng cho đúng người dùng.</li>
                        </ul>
                        <p>Sau khi nhập hoặc đồng bộ, kiểm tra lại dữ liệu trên website. Nếu bật đồng bộ Google Sheets, xem mục <strong>Hoạt động gần đây</strong> hoặc nhật ký máy chủ khi cần kiểm tra trạng thái.</p>
                    </div>
                </details>

                <details class="guide-details" open>
                    <summary class="guide-summary">
                        <i class="fas fa-user-shield"></i>
                        <h3>11. Phân quyền & Bảo mật</h3>
                    </summary>
                    <div class="guide-body">
                        <p>Quyền truy cập được kiểm tra ở giao diện và máy chủ. Chỉ cấp tài khoản cho người cần sử dụng; không chia sẻ thông tin đăng nhập.</p>
                        <ul>
                            <li><strong>Chủ sở hữu (Owner):</strong> Quản lý toàn bộ dữ liệu và tài khoản, bao gồm quyền quản trị theo các quy tắc bảo vệ tài khoản.</li>
                            <li><strong>Quản trị viên (Admin):</strong> Quản lý dữ liệu toàn gia tộc và tài khoản thông thường; chỉ Owner được cấp hoặc quản lý tài khoản Admin/Owner.</li>
                            <li><strong>Nhập liệu theo phái:</strong> Tài khoản được giao phái có thể xem gia phả và quản lý thành viên trong phạm vi phái được cấp; không thể chuyển thành viên sang phái khác.</li>
                            <li><strong>Người xem (Viewer):</strong> Chỉ xem hồ sơ chính thức, không trực tiếp thêm, sửa hoặc xóa dữ liệu; vẫn có thể gửi đề nghị cập nhật tại mục <strong>Đóng góp</strong>. Tài khoản cũ chưa được duyệt cần được Admin/Owner cấp quyền trước khi sử dụng.</li>
                        </ul>
                    </div>
                </details>

                <details class="guide-details" open>
                    <summary class="guide-summary">
                        <i class="fas fa-comments"></i>
                        <h3>12. Trợ lý tra cứu gia phả</h3>
                    </summary>
                    <div class="guide-body">
                        <p>Sau khi đăng nhập, mở nút <strong>ChatGPT gia phả</strong> ở góc dưới màn hình để hỏi về số liệu, hồ sơ và các quan hệ đã ghi nhận.</p>
                        <ul>
                            <li>Trợ lý chỉ tra cứu, không tự thêm hoặc sửa dữ liệu. Có thể hỏi bằng tiếng Việt, chẳng hạn số thành viên theo phái, thông tin của một người hoặc quan hệ giữa hai người.</li>
                            <li>Câu trả lời phụ thuộc vào dữ liệu gia phả. Nếu thiếu liên kết, kết quả có thể chưa đầy đủ; hãy đối chiếu với hồ sơ gốc.</li>
                            <li>Nếu câu hỏi cần diễn giải bằng AI, dữ liệu liên quan có thể được gửi tới OpenAI khi máy chủ đã cấu hình dịch vụ này.</li>
                        </ul>
                    </div>
                </details>

            </div>
            </article>
        </div>
    `;

}

function openImportModal() {
    const modal = document.getElementById('import-modal');
    if (modal) {
        // Reset lại form mỗi khi mở
        document.getElementById('csv-file-input').value = '';
        const statusDiv = document.getElementById('import-status');
        statusDiv.innerHTML = '';
        statusDiv.className = ''; // Xóa các class success/error/info
        
        // Reset hiển thị tên file và nút tải lên
        updateFileName(document.getElementById('csv-file-input'));

        // Reset nút upload
        const uploadBtn = document.getElementById('btn-upload-csv');
        uploadBtn.innerHTML = 'Tải lên & Xử lý';

        modal.style.display = 'block';
    }
}

function updateFileName(input) {
    const fileNameDisplay = document.getElementById('file-name-display');
    const uploadBtn = document.getElementById('btn-upload-csv');
    if (input.files.length > 0) {
        fileNameDisplay.textContent = `Đã chọn: ${input.files[0].name}`;
        fileNameDisplay.style.color = '#0f5132'; // Màu xanh lá cây đậm
        uploadBtn.disabled = false; // Kích hoạt nút tải lên
    } else {
        fileNameDisplay.textContent = 'Chưa có file nào được chọn';
        fileNameDisplay.style.color = '#6c757d'; // Màu xám
        uploadBtn.disabled = true; // Vô hiệu hóa nút
    }
}

async function handleFileUpload() {
    const fileInput = document.getElementById('csv-file-input');
    const statusDiv = document.getElementById('import-status');
    const uploadBtn = document.getElementById('btn-upload-csv');

    if (fileInput.files.length === 0) {
        alert('Vui lòng chọn một file CSV.');
        return;
    }

    const file = fileInput.files[0];
    const formData = new FormData();
    formData.append('csvfile', file); // 'csvfile' phải khớp với tên field trong upload.single() ở backend

    uploadBtn.disabled = true;
    uploadBtn.innerHTML = '⌛ Đang xử lý...';
    statusDiv.className = 'info';
    statusDiv.innerHTML = 'Đang tải file lên và xử lý, vui lòng chờ...';

    try {
        const token = localStorage.getItem('token');
        const response = await fetch(`${API_URL}/api/import-csv`, {
            method: 'POST',
            headers: {
                // 'Content-Type': 'multipart/form-data' được trình duyệt tự động thêm vào khi dùng FormData
                'Authorization': `Bearer ${token}`
            },
            body: formData
        });

        const result = await response.json();

        if (response.ok) {
            statusDiv.className = 'success';
            statusDiv.innerHTML = result.message.replace(/\n/g, '<br>'); // Thay \n bằng <br> để xuống dòng
            
            const hasWarning = result.message.includes('⚠️');

            if (hasWarning) {
                // Có cảnh báo, giữ modal mở và bật lại nút để thử lại
                uploadBtn.disabled = false;
                uploadBtn.innerHTML = 'Tải lên & Xử lý';
                uploadBtn.innerHTML = 'Tải lại (nếu cần)';
            } else {
                // Thành công không có cảnh báo, tự động đóng sau 2.5 giây
                uploadBtn.innerHTML = '✅ Thành công';
                setTimeout(() => {
                    const modal = document.getElementById('import-modal');
                    if (modal) modal.style.display = 'none';
                }, 2500);
            }

            loadMembers(); // Tải lại toàn bộ dữ liệu gia phả
        } else {
            // Server có thể trả về lỗi dạng { message: ... } hoặc { error: ... }
            throw new Error(result.message || result.error || 'Lỗi không xác định từ server.');
        }

    } catch (error) {
        console.error('Lỗi import file:', error);
        statusDiv.className = 'error';
        statusDiv.innerHTML = `❌ Lỗi: ${error.message}`;
        // Nếu có lỗi, kích hoạt lại nút để người dùng có thể thử lại
        uploadBtn.disabled = false;
        uploadBtn.innerHTML = 'Tải lên & Xử lý';
    }
}

async function exportToCSV() {
    // Cập nhật selector để tìm đúng thẻ card trong giao diện Settings mới
    const btn = document.querySelector('.settings-card[onclick="exportToCSV()"]');
    let originalText = '';
    
    if (btn) {
        originalText = btn.innerHTML;
        btn.innerHTML = '<div style="display:flex; flex-direction:column; align-items:center; justify-content:center; height:100%;"><h3>⌛ Đang xử lý...</h3><p>Đang tạo file CSV</p></div>';
        btn.style.pointerEvents = 'none'; // Chặn click nhiều lần
    }

    try {
        const token = localStorage.getItem('token');
        const response = await fetch(`${API_URL}/api/export-csv`, {
            method: 'GET',
            headers: {
                'Authorization': `Bearer ${token}`
            }
        });

        if (!response.ok) {
            const errData = await response.json();
            throw new Error(errData.message || 'Lỗi khi tạo file CSV');
        }

        const blob = await response.blob();
        const url = window.URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.style.display = 'none';
        a.href = url;
        const date = new Date().toISOString().slice(0, 10);
        a.download = `giapha_export_${date}.csv`;
        
        document.body.appendChild(a);
        a.click();
        
        window.URL.revokeObjectURL(url);
        a.remove();
    } catch (error) {
        console.error('Lỗi xuất CSV:', error);
        alert('❌ Lỗi: ' + error.message);
    } finally {
        if (btn) {
            btn.innerHTML = originalText;
            btn.style.pointerEvents = 'auto';
        }
    }
}

// Hàm xuất GEDCOM
async function exportToGEDCOM() {
    const btn = document.querySelector('.settings-card[onclick="exportToGEDCOM()"]');
    let originalText = '';
    
    if (btn) {
        originalText = btn.innerHTML;
        btn.innerHTML = '<div style="display:flex; flex-direction:column; align-items:center; justify-content:center; height:100%;"><h3>⌛ Đang xử lý...</h3><p>Đang tạo file GEDCOM</p></div>';
        btn.style.pointerEvents = 'none';
    }

    try {
        const token = localStorage.getItem('token');
        const response = await fetch(`${API_URL}/api/export-gedcom`, {
            method: 'GET',
            headers: { 'Authorization': `Bearer ${token}` }
        });

        if (!response.ok) {
            const result = await response.json().catch(() => null);
            throw new Error(result?.message || 'Lỗi khi tạo file GEDCOM');
        }

        const blob = await response.blob();
        const url = window.URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.style.display = 'none';
        a.href = url;
        a.download = `GiaPha_LeCong_${new Date().toISOString().slice(0, 10)}.ged`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        window.setTimeout(() => window.URL.revokeObjectURL(url), 1000);
    } catch (error) {
        alert('❌ Lỗi: ' + error.message);
    } finally {
        if (btn) { btn.innerHTML = originalText; btn.style.pointerEvents = 'auto'; }
    }
}


// Nhập GEDCOM vào đúng không gian dòng họ đang được chọn.
function importGedcomFile() {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.ged,.gedcom,text/plain';
    input.style.display = 'none';
    input.addEventListener('change', async () => {
        const file = input.files && input.files[0];
        if (!file) { input.remove(); return; }
        if (!/\.(ged|gedcom)$/i.test(file.name)) {
            alert('Vui lòng chọn tệp có định dạng .ged hoặc .gedcom.');
            input.remove();
            return;
        }
        if (!file.size) {
            alert('Tệp GEDCOM đang trống. Vui lòng chọn tệp khác.');
            input.remove();
            return;
        }

        // Run a lightweight browser-side preflight before uploading the file.
        let gedcomText;
        try {
            gedcomText = await file.text();
        } catch (readError) {
            alert('Không đọc được tệp GEDCOM trên thiết bị này. Vui lòng thử lại.');
            input.remove();
            return;
        }
        const normalizedGedcom = gedcomText.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
        const hasHeader = /^0\s+HEAD\s*$/m.test(normalizedGedcom);
        const hasTrailer = /^0\s+TRLR\s*$/m.test(normalizedGedcom);
        const individualCount = (normalizedGedcom.match(/^0\s+@[^@]+@\s+INDI(?:\s|$)/gm) || []).length;
        const familyCount = (normalizedGedcom.match(/^0\s+@[^@]+@\s+FAM(?:\s|$)/gm) || []).length;
        if (!hasHeader || !hasTrailer || !individualCount) {
            alert('Tệp không có cấu trúc GEDCOM hợp lệ (thiếu HEAD, TRLR hoặc hồ sơ INDI). Chưa có dữ liệu nào được tải lên.');
            input.remove();
            return;
        }
        if (individualCount > 5000) {
            alert('Tệp có ' + individualCount.toLocaleString('vi-VN') + ' hồ sơ, vượt giới hạn 5.000 thành viên.');
            input.remove();
            return;
        }
        const formData = new FormData();
        formData.append('gedcomfile', file);
        try {
            const token = localStorage.getItem('token');
            const validationResponse = await fetch(`${API_URL}/api/validate-gedcom`, {
                method: 'POST',
                headers: { Authorization: `Bearer ${token}` },
                body: formData
            });
            const validation = await validationResponse.json().catch(() => ({}));
            if (!validationResponse.ok || !validation.success) throw new Error(validation.message || 'Không thể kiểm tra tệp GEDCOM.');
            const generationSummary = Object.entries(validation.generations || {})
                .sort((a, b) => Number(a[0]) - Number(b[0]))
                .map(([generation, count]) => 'Đời ' + generation + ': ' + Number(count).toLocaleString('vi-VN'))
                .join('\\n');
            const fileSizeMb = (file.size / (1024 * 1024)).toFixed(2);
            const preview = [
                'KẾT QUẢ KIỂM TRA GEDCOM',
                'Tệp: ' + file.name,
                'Dung lượng: ' + fileSizeMb + ' MB',
                'Số thành viên: ' + Number(validation.total).toLocaleString('vi-VN'),
                'Số gia đình trong tệp: ' + familyCount.toLocaleString('vi-VN'),
                'Thành viên có liên kết gia đình: ' + Number(validation.familyRelationships || 0).toLocaleString('vi-VN'),
                '',
                'Phân bố thế hệ:',
                generationSummary || 'Không có thông tin thế hệ.',
                '',
                'Cần rà soát thiếu liên kết cha/mẹ: ' + Number(validation.missingParentLinks || 0).toLocaleString('vi-VN'),
                '',
                'Dữ liệu cùng mã sẽ được cập nhật; hồ sơ không có trong tệp sẽ không bị xóa.',
                'Các trường để trống trong tệp sẽ không ghi đè thông tin đang có.',
                '',
                'Bạn có muốn tiếp tục nhập vào dòng họ đang chọn?'
            ].join('\\n');
            if (!window.confirm(preview)) return;
            const response = await fetch(`${API_URL}/api/import-gedcom`, {
                method: 'POST',
                headers: { Authorization: `Bearer ${token}` },
                body: formData
            });
            const result = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(result.message || 'Không thể nhập GEDCOM.');
            const summary = [
                result.message || 'Đã nhập GEDCOM thành công.',
                '',
                `Tổng hồ sơ: ${Number(result.total || 0).toLocaleString('vi-VN')}`,
                `Thêm mới: ${Number(result.inserted || 0).toLocaleString('vi-VN')}`,
                `Cập nhật: ${Number(result.updated || 0).toLocaleString('vi-VN')}`,
                `Đã xác minh sau khi ghi: ${Number(result.verified || 0).toLocaleString('vi-VN')}`,
                result.orphans ? `Cần rà soát liên kết cha/mẹ: ${Number(result.orphans).toLocaleString('vi-VN')}` : 'Không phát hiện hồ sơ đời trên 1 bị thiếu cả liên kết cha và mẹ.'
            ];
            alert(summary.join('\n'));
            if (typeof loadMembers === 'function') await loadMembers();
        } catch (error) {
            alert('Lỗi nhập GEDCOM: ' + error.message);
        } finally {
            input.remove();
        }
    }, { once: true });
    document.body.appendChild(input);
    input.click();
}

// ==========================================
// BỔ SUNG: CHỨC NĂNG SỔ GIA PHẢ
// ==========================================
let currentBookId = null;
let bookInstance = null; // Biến lưu instance của PageFlip
let bookEditMode = false;
let bookEditingMemberId = null;

function setBookEditMode(enabled) {
    bookEditMode = enabled;
    const bookTab = document.getElementById('book-tab');
    bookTab?.classList.toggle('book-edit-mode', enabled);
    bookTab?.querySelectorAll('.book-member-edit').forEach(button => {
        button.hidden = !enabled;
    });

    const button = document.getElementById('btn-book-edit-mode');
    if (!button) return;
    button.setAttribute('aria-pressed', String(enabled));
    button.title = enabled ? 'Ẩn nút sửa' : 'Bật chế độ sửa';
    button.innerHTML = `<i class="fas fa-${enabled ? 'eye-slash' : 'pen'}"></i> ${enabled ? 'Ẩn nút sửa' : 'Chỉnh sửa'}`;
}

function handleBookEditPointer(event) {
    const target = event.target instanceof Element ? event.target.closest('.book-member-edit') : null;
    if (!target || !bookEditMode) return;
    event.stopPropagation();
    event.stopImmediatePropagation();
}

function handleBookEditDoubleClick(event) {
    const button = event.target instanceof Element ? event.target.closest('.book-member-edit') : null;
    if (!button || !bookEditMode) return;

    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();

    const memberId = button.dataset.memberId;
    if (!memberId || typeof window.openEditModal !== 'function') {
        console.error('Không thể mở form sửa thành viên từ Sổ gia phả.');
        return;
    }

    if (typeof window.canEditTreeMember !== 'function' || !window.canEditTreeMember(memberId)) {
        showToast('Bạn không có quyền sửa thành viên này.', 'error');
        return;
    }

    bookEditingMemberId = memberId;
    window.openEditModal(memberId, event);
}

// Hàm tải script động
function loadScript(src) {
    if (scriptPromises.has(src)) return scriptPromises.get(src);

    const promise = new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = src;
        script.async = true;
        script.onload = resolve;
        script.onerror = () => reject(new Error(`Không thể tải script: ${src}`));
        document.head.appendChild(script);
    });
    scriptPromises.set(src, promise);
    promise.catch(() => scriptPromises.delete(src));
    return promise;
}

async function renderBookTab() {
    const container = document.getElementById('book-tab');
    if (!container) return;
    
    // Nếu sách đã được vẽ rồi thì không vẽ lại (tránh mất trạng thái trang hiện tại)
    if (container.querySelector('.stf__wrapper')) return;

    container.innerHTML = '<div style="text-align:center; padding:50px; color:#666;"><i class="fas fa-spinner fa-spin fa-2x"></i><br><br>Đang đóng sách gia phả...</div>';

    try {
        // 1. Tải thư viện PageFlip
        await loadScript('https://cdn.jsdelivr.net/npm/page-flip/dist/js/page-flip.browser.js');
    } catch (e) {
        container.innerHTML = '<p style="color:red; text-align:center;">Không thể tải thư viện lật trang. Vui lòng kiểm tra kết nối mạng.</p>';
        return;
    }

    // 2. Chuẩn bị dữ liệu
    const pagesData = getSortedBookPages();
    if (pagesData.length === 0) {
         container.innerHTML = '<p style="text-align:center; padding:20px;">Chưa có dữ liệu để tạo sách.</p>';
         return;
    }

    // Xác định chế độ hiển thị theo chiều rộng vùng nội dung thực tế.
    // Không dùng window.innerWidth vì sidebar làm vùng Sổ gia phả hẹp hơn cửa sổ.
    const availableWidth = container.clientWidth || window.innerWidth;
    const isMobile = availableWidth < 900;

    // Nút in ấn cho Admin
    let adminControls = '';
    if (isAdmin()) {
        adminControls = `<button class="btn-control" id="btn-book-print" type="button" title="In sổ gia phả" aria-label="In sổ gia phả"><i class="fas fa-file-pdf"></i> In sổ</button>`;
    }
    const canEditBook = allMembers.some(member =>
        typeof window.canEditTreeMember === 'function' && window.canEditTreeMember(member.id)
    );
    const editModeControl = canEditBook
        ? `<button class="btn-control" id="btn-book-edit-mode" type="button" aria-pressed="${bookEditMode}" title="${bookEditMode ? 'Ẩn nút sửa' : 'Bật chế độ sửa'}"><i class="fas fa-pen"></i> ${bookEditMode ? 'Ẩn nút sửa' : 'Chỉnh sửa'}</button>`
        : '';

    // 3. Tạo khung HTML cho sách
    container.innerHTML = `
        <div class="book-controls">
            <!-- Search Box for Book -->
            <div class="book-search-wrapper">
                <input type="search" id="book-search-input" placeholder="Tìm..." aria-label="Tìm trong sổ gia phả">
                <div id="book-search-results" class="search-results" style="text-align:left; width:250px; left:50%; transform:translateX(-50%);"></div>
            </div>

            <button class="btn-control" id="btn-book-prev" type="button" title="Trang trước"><i class="fas fa-chevron-left"></i></button>
            
            <!-- Pagination Input (Phân trang) -->
            <div class="book-pagination">
                <input type="number" id="book-page-input" min="1" aria-label="Số trang">
                <span id="book-total-pages">/..</span>
                <button id="btn-book-goto" class="btn-control" type="button" title="Đi đến trang"><i class="fas fa-arrow-right"></i></button>
            </div>

            <button class="btn-control" id="btn-book-next" type="button" title="Trang sau"><i class="fas fa-chevron-right"></i></button>
            ${editModeControl}
            ${adminControls}
        </div>
        <div class="book-stage" id="so-gia-pha-content" style="display:flex; justify-content:center; align-items:center; overflow:hidden;">
            <div id="my-book">
                <!-- Pages will be injected here -->
            </div>
        </div>
        <p style="text-align:center; font-size:12px; color:#888; margin-top:10px;">
            <i class="fas fa-hand-pointer"></i> Vuốt hoặc kéo góc giấy để lật trang
        </p>
    `;

    const bookEl = document.getElementById('my-book');
    const bookTab = document.getElementById('book-tab');
    if (bookEditMode) bookTab.classList.add('book-edit-mode');
    let pagesHTML = '';

    // --- TRANG BÌA ---
    pagesHTML += `
        <div class="page" data-density="hard">
            <div class="page-content cover-page" data-book-print-role="cover">
                <div style="border: 3px double #d7ccc8; padding: 20px; height: 100%; display:flex; flex-direction:column; align-items:center;">
                    <div style="width:100%; flex:1; display:flex; flex-direction:column; justify-content:center;">
                        <h1 style="font-family: 'Times New Roman', serif; font-size: 2.5em; line-height: 1.3; text-align: center; color: #d7ccc8; margin: 0 0 28px; text-shadow: 1px 1px 2px #000;">GIA PHẢ<br>HỌ LÊ CÔNG</h1>
                        <p style="font-size: 1.2em; color: #d7ccc8; text-align: center; margin: 0;">Thôn Linh An, xã Nam Cửa Việt - Quảng Trị</p>
                    </div>
                    <p style="margin: 0; font-size: 0.9em; color: #a1887f;">Năm ${new Date().getFullYear()}</p>
                </div>
            </div>
        </div>
    `;

    // --- MẶT SAU CỦA BÌA (Trang lót - Trống) ---
    if (!isMobile) {
        pagesHTML += `
            <div class="page" data-density="hard">
                <div class="page-content cover-page" data-book-print-role="cover-lining" style="background-color: #5d4037; border-left: 1px solid #3e2723;"></div>
            </div>
        `;
    }

    // --- CÁC TRANG NỘI DUNG ---
    pagesData.forEach((member, index) => {
        const content = generatePageContent(member);
        
        // 1. Trang nội dung (Mặt phải)
        pagesHTML += `
            <div class="page">
                <div class="page-content notebook-page" data-book-print-role="content">
                    <div class="page-number">${index + 1}</div>
                    ${content}
                </div>
            </div>
        `;

        // 2. Trang trắng (Mặt trái - Mặt sau của tờ giấy)
        if (!isMobile) {
            pagesHTML += `
                <div class="page">
                    <div class="page-content" data-book-print-role="blank" style="
                        background-color: #f4efe3;
                        height: 100%;
                        opacity: 1;
                        box-shadow: inset -5px 0 20px rgba(0,0,0,0.04);
                        background-image: linear-gradient(rgba(120, 90, 60, 0.08) 1px, transparent 1px), linear-gradient(90deg, rgba(120, 90, 60, 0.02) 1px, transparent 1px);
                        background-size: 100% 28px, 100% 100%;
                        background-position: top left;
                    ">
                        <!-- Mặt sau trang giấy: giữ kiểu dòng kẻ giống trang nội dung -->
                    </div>
                </div>
            `;
        }
    });

    // --- TRANG BÌA SAU ---
    pagesHTML += `
        <div class="page" data-density="hard">
            <div class="page-content cover-page" data-book-print-role="back-cover" style="background-color:#5d4037;"></div>
        </div>
    `;

    bookEl.innerHTML = pagesHTML;
    bookEl.querySelectorAll('.book-member-edit').forEach(button => {
        button.hidden = !bookEditMode;
    });
    ['pointerdown', 'touchstart', 'mousedown'].forEach(eventName => {
        bookTab.removeEventListener(eventName, handleBookEditPointer, true);
        bookTab.addEventListener(eventName, handleBookEditPointer, true);
    });
    bookTab.removeEventListener('dblclick', handleBookEditDoubleClick, true);
    bookTab.addEventListener('dblclick', handleBookEditDoubleClick, true);
    const editModeButton = document.getElementById('btn-book-edit-mode');
    if (editModeButton) {
        editModeButton.onclick = () => {
            setBookEditMode(!bookEditMode);
        };
    }

    // 4. Khởi tạo PageFlip
    // Kích thước sách: Mobile thì full màn hình trừ lề, PC thì cố định đẹp
    const bookStage = document.getElementById('so-gia-pha-content');
    const stageWidth = bookStage?.clientWidth || availableWidth;
    const minWidth = isMobile ? 180 : 300;
    // Chiều rộng mỗi trang không vượt quá vùng hiển thị sau khi trừ lề.
    const width = isMobile
        ? Math.max(minWidth, Math.min(stageWidth - 24, 400))
        : 450;
    const height = isMobile ? Math.max(320, Math.min(window.innerHeight - 180, 600)) : 650;

    bookInstance = new St.PageFlip(bookEl, {
        width: width,
        height: height,
        size: isMobile ? "stretch" : "fixed",
        minWidth: minWidth,
        maxWidth: isMobile ? 400 : 600,
        minHeight: isMobile ? 320 : 400,
        maxHeight: 800,
        maxShadowOpacity: 0.5,
        showCover: true,
        usePortrait: true,
        mobileScrollSupport: true,
        startPage: 0
    });

    bookInstance.loadFromHTML(document.querySelectorAll('.page'));

    // 5. Gắn sự kiện điều khiển
    // Hàm cuộn lên đầu sách khi chuyển trang
    const handleBookPageChange = () => {
        const element = document.getElementById("so-gia-pha-content");
        if (element) {
            const rect = element.getBoundingClientRect();
            const headerOffset = 100; // Trừ đi chiều cao header sticky
            
            // Chỉ cuộn nếu đỉnh sách bị khuất phía trên
            if (rect.top < headerOffset) {
                const offsetPosition = rect.top + window.pageYOffset - headerOffset;
                window.scrollTo({ top: offsetPosition, behavior: 'smooth' });
            }
        }
    };

    document.getElementById('btn-book-prev').onclick = () => {
        bookInstance.flipPrev();
        setTimeout(handleBookPageChange, 600);
    };
    document.getElementById('btn-book-next').onclick = () => {
        bookInstance.flipNext();
        setTimeout(handleBookPageChange, 600);
    };

    // Xử lý nhảy trang (Pagination)
    const goToPage = () => {
        const input = document.getElementById('book-page-input');
        if (!input) return;
        let p = parseInt(input.value);
        const totalContent = pagesData.length;
        
        if (isNaN(p) || p < 1) p = 1;
        if (p > totalContent) p = totalContent;
        
        // Tính toán index vật lý dựa trên trang nội dung p
        let targetIndex = 0;
        if (isMobile) targetIndex = p; // Bìa(0), Trang 1(1)...
        else targetIndex = 2 + (p - 1) * 2; // Bìa(0), Lót(1), Trang 1 Front(2)...

        bookInstance.flip(targetIndex);
        handleBookPageChange();
    };

    document.getElementById('btn-book-goto').onclick = goToPage;
    document.getElementById('book-page-input').addEventListener('keypress', (e) => {
        if (e.key === 'Enter') goToPage();
    });

    if (isAdmin()) {
        document.getElementById('btn-book-print').onclick = printRenderedGenealogyBook;
    }

    const updateInfo = () => {
        const currentIndex = bookInstance.getCurrentPageIndex();
        const totalContent = pagesData.length;
        
        let displayPage = 0; // Mặc định là 0 nếu ở trang bìa
        if (isMobile) {
            // Mobile: Bìa(0), Trang 1..N(1..N)
            if (currentIndex > 0 && currentIndex <= totalContent) displayPage = currentIndex;
            else if (currentIndex > totalContent) displayPage = totalContent;
        } else {
            // PC: Bìa(0), Lót(1), Trang 1 Phải(2), Trang 1 Sau(3), Trang 2 Phải(4)...
            if (currentIndex >= 1) {
                // Cặp (1,2) là Trang 1, Cặp (3,4) là Trang 2
                displayPage = Math.floor((currentIndex + 1) / 2);
                if (displayPage > totalContent) displayPage = totalContent;
            }
        }
        
        // Cập nhật input thay vì span text
        const input = document.getElementById('book-page-input');
        if(input && document.activeElement !== input) input.value = displayPage > 0 ? displayPage : "";
        
        const totalSpan = document.getElementById('book-total-pages');
        if(totalSpan) totalSpan.innerText = `/ ${totalContent}`;
    };

    bookInstance.on('flip', updateInfo);
    updateInfo();

    // --- LOGIC TÌM KIẾM TRONG SỔ ---
    const searchInput = document.getElementById('book-search-input');
    const searchResults = document.getElementById('book-search-results');

    if (searchInput && searchResults) {
        // Ẩn kết quả khi click ra ngoài
        document.addEventListener('click', (e) => {
            if (!searchInput.contains(e.target) && !searchResults.contains(e.target)) {
                searchResults.style.display = 'none';
            }
        });

        searchInput.addEventListener('input', (e) => {
            const term = normalizeVietnameseSearchText(e.target.value);
            searchResults.innerHTML = '';
            
            if (!term) {
                searchResults.style.display = 'none';
                return;
            }

            // Tìm trong toàn bộ thành viên
            const matched = allMembers.filter(m =>
                normalizeVietnameseSearchText(m.full_name || '').includes(term)
            );
            
            if (matched.length === 0) {
                searchResults.innerHTML = '<div class="search-item" style="cursor:default; color:#999;">Không tìm thấy kết quả</div>';
            } else {
                matched.slice(0, 10).forEach(m => {
                    const div = document.createElement('div');
                    div.className = 'search-item';
                    div.innerHTML = `<strong>${escapeManagedUserText(m.full_name || '')}</strong> <small>(Đời ${escapeManagedUserText(m.generation || 'Chưa rõ')})</small>`;
                    div.onclick = () => {
                        // Logic xác định trang chứa thông tin thành viên này
                        let pageIndex = -1;

                        // 1. Kiểm tra xem người này có trang riêng không (là chủ hộ trong pagesData)
                        pageIndex = pagesData.findIndex(p => String(p.id) === String(m.id));

                        // 2. Nếu không, tìm cha (fid) để đến trang của cha
                        if (pageIndex === -1 && m.fid) pageIndex = pagesData.findIndex(p => String(p.id) === String(m.fid));

                        // 3. Nếu không, tìm mẹ (mid) -> tìm chồng của mẹ (cha dượng/cha ruột)
                        if (pageIndex === -1 && m.mid) {
                            const mother = allMembers.find(x => String(x.id) === String(m.mid));
                            if (mother && mother.pid) pageIndex = pagesData.findIndex(p => String(p.id) === String(mother.pid));
                        }

                        // 4. Nếu là vợ, tìm chồng (pid)
                        if (pageIndex === -1 && m.pid) pageIndex = pagesData.findIndex(p => String(p.id) === String(m.pid));

                        if (pageIndex !== -1) {
                            // Tính toán index trang thực tế trong PageFlip
                            // PC: Bìa(0), Lót(1), [Member0(2), Trắng(3)], [Member1(4), Trắng(5)]...
                            // Mobile: Bìa(0), Member0(1), Member1(2)...
                            const coverCount = isMobile ? 1 : 2; 
                            const multiplier = isMobile ? 1 : 2; 
                            const targetFlipIndex = coverCount + (pageIndex * multiplier);
                            
                            bookInstance.flip(targetFlipIndex);
                            handleBookPageChange();
                            showToast(`Đã chuyển đến trang gia phả của gia đình: ${pagesData[pageIndex].full_name}`);
                        } else {
                            alert(`Không tìm thấy trang thông tin chi tiết cho thành viên này trong sổ.`);
                        }
                        
                        searchInput.value = '';
                        searchResults.style.display = 'none';
                    };
                    searchResults.appendChild(div);
                });
            }
            searchResults.style.display = 'block';
        });
    }
}

function getBookMemberOrder(member) {
    const order = Number.parseInt(member?.order, 10);
    return Number.isNaN(order) ? 999 : order;
}

// --- BỔ SUNG: Hàm lấy danh sách các trang sách theo thứ tự tuyến tính ---
function getSortedBookPages() {
    let pages = allMembers.filter(m => {
        const isBloodline = String(m.id) === '1' || m.fid || m.mid;
        return isBloodline && m.gender === 'Nam';
    });

    // Tạo Map để tra cứu nhanh cha mẹ
    const memberMap = new Map(allMembers.map(m => [String(m.id), m]));

    // Hàm đệ quy lấy chuỗi thứ tự tổ tiên: [Order Cụ, Order Ông, Order Cha, Order Mình]
    const getAncestryChain = (member) => {
        let chain = [];
        let current = member;
        // Duyệt ngược lên tối đa 10 đời để tránh lặp vô tận nếu dữ liệu lỗi
        let safety = 0;
        while (current && safety < 10) {
            // Thêm order của người hiện tại vào đầu chuỗi
            chain.unshift(getBookMemberOrder(current));
            
            // Tìm cha/mẹ để leo lên tiếp
            if (current.fid) current = memberMap.get(String(current.fid));
            else if (current.mid) current = memberMap.get(String(current.mid));
            else current = null; // Hết đường
            
            safety++;
        }
        return chain;
    };

    // Sắp xếp theo logic: Đời -> Phái -> Thứ tự con
    pages.sort((a, b) => {
        // 1. Ưu tiên Đời (Generation)
        const genA = parseInt(a.generation) || 999;
        const genB = parseInt(b.generation) || 999;
        if (genA !== genB) return genA - genB;

        // 2. Tiếp theo là Phái (Branch)
        // Quy đổi: Gốc/0 -> 0, còn lại giữ nguyên để so sánh chuỗi
        const branchA = (a.branch === 'Gốc' || !a.branch || a.branch === '0') ? '0' : String(a.branch);
        const branchB = (b.branch === 'Gốc' || !b.branch || b.branch === '0') ? '0' : String(b.branch);
        
        if (branchA !== branchB) {
            return branchA.localeCompare(branchB, undefined, { numeric: true });
        }

        // 3. Quan trọng: Sắp xếp theo dòng họ (Ancestry Chain)
        // So sánh từng cấp order của tổ tiên. Ai có cha/ông là anh thì đứng trước.
        const chainA = getAncestryChain(a);
        const chainB = getAncestryChain(b);
        
        const len = Math.min(chainA.length, chainB.length);
        for (let i = 0; i < len; i++) {
            if (chainA[i] !== chainB[i]) {
                return chainA[i] - chainB[i];
            }
        }
        
        // Nếu chuỗi giống nhau (anh em ruột), người có chuỗi ngắn hơn (đời cao hơn - ít xảy ra ở đây do đã sort Gen) hoặc order chính mình sẽ quyết định
        return chainA.length - chainB.length;
    });

    return pages;
}

// --- HÀM MỚI: In Sổ Gia Phả ra PDF (Chỉ Admin) ---
// --- HÀM MỚI: In Sổ Gia Phả (Sử dụng trình in mặc định của trình duyệt) ---
async function printGenealogyBook() {
    if (!isAdmin()) return;

    const pagesData = getSortedBookPages();
    if (pagesData.length === 0) {
        alert("Không có dữ liệu để in.");
        return;
    }

    // Tạo cửa sổ in mới
    const printWindow = window.open('', '_blank');
    if (!printWindow) {
        alert('Trình duyệt đã chặn cửa sổ bật lên. Vui lòng cho phép trang web này mở cửa sổ mới để in.');
        return;
    }

    // Chuẩn bị nội dung HTML
    let htmlContent = `
    <!DOCTYPE html>
    <html>
    <head>
        <title>In Sổ Gia Phả</title>
        <link href="https://fonts.googleapis.com/css2?family=Dancing+Script:wght@400;500;600;700&display=swap" rel="stylesheet">
        <link href="https://fonts.googleapis.com/css2?family=Times+New+Roman&display=swap" rel="stylesheet">
        <style>
            @page {
                size: A4;
                margin: 0;
            }
            body {
                margin: 0;
                padding: 0;
                background-color: #f4ecd8;
                font-family: 'Dancing Script', cursive;
                -webkit-print-color-adjust: exact !important;
                print-color-adjust: exact !important;
            }
            .print-page {
                width: 210mm;
                min-height: 296mm; /* A4 height */
                height: auto; /* Cho phép giãn chiều cao nếu nội dung dài */
                position: relative;
                page-break-after: always;
                overflow: visible; /* Hiển thị hết nội dung */
                background-color: #f4ecd8;
                /* Tái tạo nền giấy cũ */
                background-image:
                    linear-gradient(90deg, rgba(139, 69, 19, 0.15) 1px, transparent 1px),
                    linear-gradient(rgba(139, 69, 19, 0.15) 1px, transparent 1px);
                background-size: 25px 25px;
                box-shadow: inset 0 0 50px rgba(0, 0, 0, 0.05);
                border: 1px solid #d2b48c;
                padding: 40px;
                box-sizing: border-box;
            }
            /* Trang bìa */
            .cover-page {
                background-color: #3e2723 !important;
                background-image: none !important;
                color: #d7ccc8 !important;
                display: flex;
                flex-direction: column;
                justify-content: center;
                align-items: center;
                text-align: center;
                border: 10px double #5d4037;
            }
            .cover-border {
                border: 3px double #d7ccc8;
                padding: 40px;
                width: 80%;
                height: 80%;
                display: flex;
                flex-direction: column;
                justify-content: center;
                align-items: center;
            }
            .cover-main {
                width: 100%;
                flex: 1;
                display: flex;
                flex-direction: column;
                justify-content: center;
            }
            /* Typography cho nội dung */
            .page-number {
                position: absolute;
                bottom: 20px;
                right: 30px;
                font-family: serif;
                font-size: 12pt;
                color: #8d6e63;
                font-style: italic;
            }
            .genealogy-ink .page-header {
                margin-bottom: 8px;
                padding-bottom: 8px;
            }
            .genealogy-ink .page-content-body {
                margin-top: 8px;
            }
            .genealogy-ink .mother-info strong {
                font-size: 1.1em;
                font-weight: 700;
            }
            .book-member-edit { display: none !important; }
            .genealogy-ink,
            .genealogy-ink * {
                color: #0b2f4a !important;
            }
            .genealogy-ink .father-name {
                color: #ff0000 !important;
            }
            .generation-title {
                color: #e57373 !important;
                font-size: 20pt;
                font-weight: 500;
                text-align: center;
                margin-bottom: 20px;
                margin-top: 0;
                text-shadow: none;
            }
            .generation-title .generation-number {
                font-size: 18pt;
                font-weight: 500;
            }
            .branch-name {
                display: block;
                font-size: 14pt;
                color: #e65100 !important;
                font-weight: 700;
                margin-top: 5px;
            }
            .main-couple {
                text-align: center;
                margin-bottom: 30px;
            }
            .father-name {
                font-size: 20pt;
                font-weight: bold;
                border-bottom: 2px solid #0b2f4a;
                display: inline-block;
                margin-bottom: 10px;
                color: #0b2f4a;
            }
            .mother-info {
                font-size: 16pt;
                color: #0b2f4a;
                margin-top: 5px;
            }
            .secondary-wife-divider {
                width: 40%;
                margin: 8px auto 4px;
                border-top: 1px dashed #a1887f;
                opacity: 0.4;
            }
            .family-group .mother-info {
                font-size: 16pt;
                color: #0b2f4a;
                margin: 0;
                line-height: 1.2;
                text-align: center;
            }
            .family-group .secondary-wife-info {
                white-space: nowrap;
            }
            .sinh-ha-title {
                font-size: 18pt;
                text-align: center;
                margin-top: 25px;
                margin-bottom: 15px;
                text-decoration: underline;
                font-weight: bold;
                color: #0b2f4a;
            }
            .family-group .sinh-ha-title {
                margin-top: 2px;
                margin-bottom: 6px;
            }
            .children-grid {
                padding-left: 20px;
            }
            .child-line {
                font-size: 15pt;
                line-height: 1.6;
                margin-bottom: 5px;
                border-bottom: 1px dotted #ccc;
                display: flex;
                align-items: baseline;
                color: #0b2f4a;
            }
            .order-no {
                font-weight: bold;
                margin-right: 4px;
                min-width: 20px;
            }
            .name {
                font-weight: 600;
            }
            .note {
                font-size: 13pt;
                font-style: italic;
                color: #0b2f4a;
                margin-left: 5px;
            }
            /* Ẩn các icon không cần thiết khi in */
            .icon-next { display: none; }
        </style>
    </head>
    <body>
    `;

    // 1. Thêm Trang Bìa
    htmlContent += `
        <div class="print-page cover-page">
            <div class="cover-border">
                <div class="cover-main">
                    <h1 style="font-family: 'Times New Roman', serif; font-size: 40pt; line-height: 1.3; margin: 0 0 28px; text-shadow: 1px 1px 2px #000;">GIA PHẢ<br>HỌ LÊ CÔNG</h1>
                    <p style="font-size: 20pt; margin: 0; font-family: 'Times New Roman', serif;">Thôn Linh An, xã Nam Cửa Việt - Quảng Trị</p>
                </div>
                <p style="margin: 0; font-size: 16pt; font-family: 'Times New Roman', serif;">Năm ${new Date().getFullYear()}</p>
            </div>
        </div>
    `;

    // 2. Thêm Các Trang Nội Dung
    pagesData.forEach((member, index) => {
        const content = generatePageContent(member);
        htmlContent += `
            <div class="print-page">
                <div class="page-number">${index + 1}</div>
                <div class="genealogy-ink">${content}</div>
            </div>
        `;
    });

    htmlContent += `
        <script>
            // Tự động in khi tải xong
            window.onload = function() {
                setTimeout(function() {
                    window.print();
                }, 1000); // Đợi 1 giây để font chữ tải xong
            };
        </script>
    </body>
    </html>
    `;

    // Ghi nội dung vào cửa sổ mới
    printWindow.document.open();
    printWindow.document.write(htmlContent);
    printWindow.document.close();
}

// --- HÀM MỚI: Tạo nội dung HTML cho 1 trang sách (Tách từ displayFamilyPage cũ) ---
function generatePageContent(father) {
    // Helper: Format ngày sinh - mất
    const getLifeDates = (m) => {
        return ''; // Tạm ẩn ngày tháng năm sinh/mất theo yêu cầu
        /*
        if (!m || (!m.birth_date && !m.death_date)) return '';
        const birth = m.birth_date || '...';
        const death = m.death_date ? m.death_date : ((m.is_live === false || m.is_live === '0' || m.is_live === 0) ? '?' : 'nay');
        return `<span class="life-dates">(${birth} - ${death})</span>`;
        */
    };

    // Find all spouses, sorted by order
    const spouseIds = new Set();
    if (father.pid) {
        const primarySpouse = allMembers.find(m => String(m.id) === String(father.pid));
        if (primarySpouse) spouseIds.add(primarySpouse.id);
    }
    allMembers.forEach(m => {
        if (String(m.pid) === String(father.id)) {
            spouseIds.add(m.id);
        }
    });
    const hasSpouseName = member => {
        const name = String(member?.full_name || '').trim();
        return name && !/^(chưa có thông tin|chưa có tên|không rõ|unknown|n\/a|-)$/.test(name.toLocaleLowerCase('vi'));
    };
    const spouses = Array.from(spouseIds)
        .map(id => allMembers.find(m => String(m.id) === String(id)))
        .filter(hasSpouseName)
        .sort((a, b) => getBookMemberOrder(a) - getBookMemberOrder(b));

    // --- NEW LOGIC: Group children by mother ---
    const families = spouses.map(wife => {
        const childrenOfWife = allMembers
            .filter(child => String(child.fid) === String(father.id) && String(child.mid) === String(wife.id))
            .sort((a, b) => getBookMemberOrder(a) - getBookMemberOrder(b))
            .map(child => ({
                ...child,
                hasChildren: allMembers.some(grandchild => String(grandchild.fid) === String(child.id) || String(grandchild.mid) === String(child.id))
            }));
        return { wife, children: childrenOfWife };
    });

    // Find children with unknown mother
    const unknownMotherChildren = allMembers
        .filter(child => String(child.fid) === String(father.id) && (!child.mid || child.mid === ''))
        .sort((a, b) => getBookMemberOrder(a) - getBookMemberOrder(b))
        .map(child => ({
            ...child,
            hasChildren: allMembers.some(grandchild => String(grandchild.fid) === String(child.id) || String(grandchild.mid) === String(child.id))
        }));

    // --- GENERATE HTML ---
    let childDisplayOrder = 0;
    const renderChildrenList = (children, restartNumbering = false) => {
        if (children.length === 0) {
            return '<p style="font-style: italic; color: #666; padding-left: 40px;">(Chưa có thông tin)</p>';
        }
        let displayOrder = restartNumbering ? 0 : childDisplayOrder;
        return children.map(child => {
            displayOrder += 1;
            if (!restartNumbering) childDisplayOrder = displayOrder;
            const note = child.gender === 'Nữ' && child.note
                ? `<span class="note">(gả tại ${escapeManagedUserText(child.note)})</span>`
                : '';
            return `
                <div class="child-line">
                    <span class="order-no" style="font-weight:bold; min-width:20px;">${displayOrder}.</span>
                    <span class="name" style="font-weight:600; color: #3e2723;">${escapeManagedUserText(child.full_name || '')}</span>
                    ${getLifeDates(child)}
                    <span style="font-size: 0.85em; font-style: italic; margin-left: 5px; color: #5d4037;">${note}</span>
                    ${renderBookEditButton(child)}
                </div>
            `;
        }).join('');
    };

    let pageContentHtml = '';
    if (families.length > 0) {
        pageContentHtml += families.map((fam, index) => {
            // FIX: Xử lý hiển thị Chính thất/Kế thất để tránh trùng lặp và canh giữa đẹp mắt
            let motherInfoHtml = '';
            
            if (index > 0) {
                motherInfoHtml = `
                    <div class="secondary-wife-divider"></div>
                    <p class="mother-info secondary-wife-info">
                        Kế thất: <strong>${escapeManagedUserText(fam.wife.full_name || '')}</strong>
                        ${getLifeDates(fam.wife)}
                        ${fam.wife.note ? `(${escapeManagedUserText(fam.wife.note)})` : ''}
                        ${renderBookEditButton(fam.wife)}
                    </p>`;
            }

            return `
                <div class="family-group" style="margin-top: 8px;">
                    ${motherInfoHtml}
                    <h3 class="sinh-ha-title" style="font-size: 1.5rem; margin-top: 2px; margin-bottom: 6px;">Sinh hạ</h3>
                    <div class="children-grid">${renderChildrenList(fam.children, index > 0)}</div>
                </div>
            `;
        }).join('');
    }

    if (unknownMotherChildren.length > 0) {
        pageContentHtml += `
            <div class="family-group" style="margin-top: 8px;">
                <div style="width: 40%; margin: 25px auto 10px; border-top: 1px dashed #a1887f; opacity: 0.4;"></div>
                <p class="mother-info" style="text-align: center; margin-bottom: 10px; margin-top: 0; color: #5d4037;">
                    Con (không rõ mẹ)
                </p>
                <h3 class="sinh-ha-title" style="font-size: 1.5rem; margin-top: 2px; margin-bottom: 6px;">Sinh hạ</h3>
                <div class="children-grid">${renderChildrenList(unknownMotherChildren)}</div>
            </div>
        `;
    }

    if (pageContentHtml === '') {
        pageContentHtml = '<p style="text-align: center; font-style: italic; color: #666; padding-top: 40px;">Chưa có thông tin đời sau.</p>';
    }

    // Main spouse for header (Chính thất)
    const mainSpouse = spouses.length > 0 ? spouses[0] : null;
    const mainSpouseHtml = mainSpouse 
        ? `<p class="mother-info">Chính thất: <strong>${escapeManagedUserText(mainSpouse.full_name || '')}</strong> ${getLifeDates(mainSpouse)} ${mainSpouse.note ? `(${escapeManagedUserText(mainSpouse.note)})` : ''} ${renderBookEditButton(mainSpouse)}</p>`
        : '';

    // --- BỔ SUNG: Hiển thị tên Phái (Nhất, Nhì, Ba, Bốn) ---
    const branchNameMap = {
        '1': 'Nhất',
        '2': 'Nhì',
        '3': 'Ba',
        '4': 'Bốn'
    };
    const branchName = branchNameMap[father.branch];
    const branchDisplay = branchName ? `<span class="branch-name">Phái ${branchName}</span>` : '';

    return `
        <div class="page-header" style="padding-top: 12px;">
            <h2 class="generation-title" style="margin-top: 0; margin-bottom: 10px;">Đời thứ <span class="generation-number">${escapeManagedUserText(father.generation || 'Chưa rõ')}</span> ${branchDisplay}</h2>
            <div class="main-couple" style="margin-top: 0; margin-bottom: 12px;">
                <p class="father-name" style="margin-top: 0; margin-bottom: 6px;">${escapeManagedUserText(father.full_name || '')} <span style="display:block; margin-top:0;">${getLifeDates(father)}</span> ${renderBookEditButton(father)}</p>
                ${mainSpouseHtml}
            </div>
        </div>
        <div class="page-content-body" style="padding-top: 0;">
            ${pageContentHtml}
        </div>
    `;
}

function renderBookEditButton(member) {
    if (typeof window.canEditTreeMember !== 'function' || !window.canEditTreeMember(member.id)) return '';
    const memberId = escapeManagedUserText(member.id);
    const memberName = escapeManagedUserText(member.full_name || 'thành viên');
    return `<button type="button" class="book-member-edit" data-member-id="${memberId}" aria-label="Nhấp đúp để sửa thông tin ${memberName}" title="Nhấp đúp để sửa thông tin"><i class="fas fa-pen"></i><span>Sửa</span></button>`;
}

function navigateToChild(childId) {
    displayFamilyPage(childId);
}
window.navigateToChild = navigateToChild;

function handleTreeSearch(input, resultsContainer) {
    const filter = normalizeVietnameseSearchText(input.value);

    if (!filter) {
        resultsContainer.style.display = 'none';
        return;
    }

    const results = allMembers.filter(m => normalizeVietnameseSearchText(m.full_name).includes(filter));

    resultsContainer.innerHTML = '';
    if (results.length > 0) {
        results.slice(0, 5).forEach(member => {
            const div = document.createElement('div');
            div.className = 'search-item';
            div.innerHTML = `${member.full_name} (Đời thứ ${member.generation})`;
            div.onclick = () => {
                const generationSelect = document.getElementById('tree-gen-limit');
                if (generationSelect) generationSelect.value = '0';
                if (typeof window.focusTreeMember === 'function') {
                    window.focusTreeMember(member.id, allMembers);
                } else if (typeof zoomToNode === 'function') {
                    zoomToNode(member.id);
                }
                input.value = '';
                resultsContainer.style.display = 'none';
            };
            resultsContainer.appendChild(div);
        });
        resultsContainer.style.display = 'block';
    } else {
        resultsContainer.style.display = 'none';
    }
}

function renderDashboardTab() {
    const wrapper = document.getElementById('stats-content-wrapper');
    if (!wrapper) return;

    // Chèn HTML dashboard vào
    wrapper.innerHTML = `
        <section class="dashboard-heading">
            <div>
                <h2>TỔNG QUAN GIA PHẢ</h2>
                <p>Theo dõi thành viên, thế hệ và hoạt động của dòng họ.</p>
            </div>
        </section>
        <div class="stats-grid dashboard-stat-grid">
            <div class="stat-card">
                <div class="stat-icon">
                    <i class="bi bi-people-fill" aria-hidden="true"></i>
                </div>
                <div class="stat-info">
                    <h3>Tổng thành viên</h3>
                    <div class="stat-number" id="totalMembers">—</div>
                </div>
            </div>
            <div class="stat-card">
                <div class="stat-icon">
                    <i class="bi bi-layers-fill" aria-hidden="true"></i>
                </div>
                <div class="stat-info">
                    <h3>Số thế hệ</h3>
                    <div class="stat-number" id="generationCount">—</div>
                </div>
            </div>
            <div class="stat-card">
                <div class="stat-icon">
                    <i class="bi bi-person-standing" aria-hidden="true"></i>
                </div>
                <div class="stat-info">
                    <h3>Nam</h3>
                    <div class="stat-number" id="maleCount">—</div>
                </div>
            </div>
            <div class="stat-card">
                <div class="stat-icon">
                    <i class="bi bi-person-standing-dress" aria-hidden="true"></i>
                </div>
                <div class="stat-info">
                    <h3>Nữ</h3>
                    <div class="stat-number" id="femaleCount">—</div>
                </div>
            </div>
        </div>
        <div class="dashboard-columns">
            <div class="dashboard-col">
                <h3>Phân bố theo Thế hệ</h3>
                <div id="gen-list-container"></div>
            </div>
            <div class="dashboard-col">
                <h3>Thành phần Gia tộc</h3>
                <div style="height: 300px; position: relative; width: 100%;">
                    <canvas id="chartComp"></canvas>
                </div>
            </div>
        </div>
        <div class="dashboard-columns">
            <div class="dashboard-col">
                <h3>Phân bổ theo Phái</h3>
                <div id="branch-list-container"></div>
            </div>
            <div class="dashboard-col">
                <h3>Tình trạng sinh tử</h3>
                <div style="height: 300px; position: relative; width: 100%;">
                    <canvas id="chartStatus"></canvas>
                </div>
            </div>
        </div>
        <div class="dashboard-columns">
            <div class="dashboard-col">
                <h3>🎂 Sinh nhật sắp tới (30 ngày)</h3>
                <div id="upcoming-birthdays" style="max-height: 300px; overflow-y: auto;"></div>
            </div>
            <div class="dashboard-col">
                <h3>🕯️ Ngày giỗ sắp tới (30 ngày)</h3>
                <div id="upcoming-death-annivs" style="max-height: 300px; overflow-y: auto;"></div>
            </div>
        </div>
        <div class="dashboard-columns">
            <div class="dashboard-col dashboard-family-stats">
                <h3>Thống kê gia đình và thành viên</h3>
                <div class="dashboard-family-stats-table-wrap">
                    <table class="dashboard-family-stats-table">
                        <thead><tr><th>Thông tin</th><th>Số lượng</th></tr></thead>
                        <tbody>
                            <tr><td>Số gia đình (cặp cha-mẹ)</td><td id="familyCount">—</td></tr>
                            <tr><td>Gia đình có con có thông tin sinh</td><td id="familiesWithBirthCount">—</td></tr>
                            <tr><td>Người có ảnh</td><td id="membersWithImageCount">—</td></tr>
                            <tr><td>Người có đủ ngày-tháng-năm sinh</td><td id="membersWithFullBirthDateCount">—</td></tr>
                            <tr><td>Người có năm sinh</td><td id="membersWithBirthYearCount">—</td></tr>
                            <tr><td>Người có bất kỳ thông tin sinh</td><td id="membersWithBirthInfoCount">—</td></tr>
                            <tr><td>Người có 2 vợ</td><td id="menWithTwoWivesCount">—</td></tr>
                            <tr><td>Người có 3 vợ</td><td id="menWithThreeWivesCount">—</td></tr>
                            <tr><td>HVVD</td><td id="hvvdCount">—</td></tr>
                        </tbody>
                    </table>
                </div>
            </div>
        </div>
        <div class="dashboard-columns">
            <div class="dashboard-col" style="grid-column: 1 / -1;">
                <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 15px;">
                    <h3 style="margin: 0;">Hoạt động gần đây</h3>
                    ${isAdmin() ? `
                        <button onclick="clearActivities()" style="background: #fee2e2; color: #dc2626; border: none; padding: 6px 12px; border-radius: 6px; cursor: pointer; font-size: 0.85em; font-weight: 600; transition: background 0.2s;">
                            <i class="fas fa-trash-alt"></i> Xóa lịch sử
                        </button>
                    ` : ''}
                </div>
                <div id="recent-activities" style="max-height: 300px; overflow-y: auto;"></div>
            </div>
        </div>
        ${isAdmin() ? `
        <div class="dashboard-columns"><div class="dashboard-col" style="grid-column:1/-1;"><div class="data-center-dashboard-link"><div><h3><i class="bi bi-shield-check"></i> Nhật ký & Khôi phục dữ liệu</h3><p>Xem lịch sử thao tác và quản lý bản sao lưu tại trung tâm quản trị.</p></div><button type="button" onclick="openDataManagementTab()">Mở trung tâm <i class="bi bi-arrow-right"></i></button></div></div></div>
        ` : ''}

    `;

    const renderVersion = ++dashboardRenderVersion;
    scheduleAfterFirstPaint(() => {
        if (renderVersion !== dashboardRenderVersion) return;
        loadRecentActivities();
        loadVisitCount();
        loadAppVersion();
    });

    if (!window.Chart && !chartLoadScheduled) {
        chartLoadScheduled = true;
        scheduleAfterFirstPaint(() => {
            loadScript('https://cdn.jsdelivr.net/npm/chart.js')
                .then(() => {
                    if (document.querySelector('#dashboard-tab.active')) renderDashboardTab();
                })
                .catch(error => console.error('Không thể tải thư viện biểu đồ:', error));
        });
    }

    if (!hasLoadedMembers) return;

    // --- Tính toán ---
    const total = allMembers.length;
    const males = allMembers.filter(m => m.gender === 'Nam').length;
    const females = total - males;
    const spouses = allMembers.filter(m => m.pid && !m.fid && !m.mid).length;
    const coreMembers = total - spouses;
    const normalizeRelationId = value => {
        const id = String(value || '').trim();
        return id && id !== '0' && id.toLowerCase() !== 'null' && id.toLowerCase() !== 'undefined' ? id : '';
    };
    const memberById = new Map(allMembers.map(member => [normalizeRelationId(member.id), member]).filter(([id]) => id));
    const families = new Set();
    const familiesWithBirthInfo = new Set();
    const spouseIdsByMan = new Map();
    const getFamilyKey = (fatherId, motherId) => JSON.stringify([fatherId, motherId]);
    const addFamily = (fatherId, motherId) => {
        const familyKey = getFamilyKey(fatherId, motherId);
        families.add(familyKey);
        return familyKey;
    };
    let membersWithImage = 0;
    let membersWithBirthYear = 0;
    let membersWithFullBirthDate = 0;
    let membersWithBirthInfo = 0;
    let hvvdCount = 0;

    const hasValidDate = (year, month, day) => {
        const date = new Date(0);
        date.setFullYear(year, month - 1, day);
        return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
    };
    const hasYear = value => {
        const match = String(value).match(/\b(\d{4})\b/);
        return Boolean(match && Number(match[1]) > 0);
    };
    const hasFullDate = value => {
        const text = String(value).trim();
        let match = text.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
        if (match) return hasValidDate(Number(match[1]), Number(match[2]), Number(match[3]));
        match = text.match(/^(\d{1,2})([/. -])(\d{1,2})\2(\d{4})$/);
        return Boolean(match && hasValidDate(Number(match[4]), Number(match[3]), Number(match[1])));
    };

    allMembers.forEach(member => {
        const birthDate = String(member.birth_date || '').trim();
        if (String(member.full_name || '').toLocaleUpperCase().includes('HVVD')) hvvdCount++;
        if (member.image && String(member.image).trim()) membersWithImage++;
        if (birthDate) {
            membersWithBirthInfo++;
            if (hasYear(birthDate)) membersWithBirthYear++;
            if (hasFullDate(birthDate)) membersWithFullBirthDate++;
        }

        const fatherId = normalizeRelationId(member.fid);
        const motherId = normalizeRelationId(member.mid);
        if (fatherId && motherId) {
            const familyKey = addFamily(fatherId, motherId);
            if (birthDate) familiesWithBirthInfo.add(familyKey);
        }

        const memberId = normalizeRelationId(member.id);
        const partner = memberById.get(normalizeRelationId(member.pid));
        if (!partner || normalizeRelationId(partner.id) === memberId) return;
        const man = member.gender === 'Nam' ? member : partner.gender === 'Nam' ? partner : null;
        const wife = member.gender === 'Nữ' ? member : partner.gender === 'Nữ' ? partner : null;
        if (!man || !wife) return;
        const manId = normalizeRelationId(man.id);
        const wifeId = normalizeRelationId(wife.id);
        if (!manId || !wifeId) return;
        addFamily(manId, wifeId);
        if (!spouseIdsByMan.has(manId)) spouseIdsByMan.set(manId, new Set());
        spouseIdsByMan.get(manId).add(wifeId);
    });
    const wifeCounts = Array.from(spouseIdsByMan.values(), wifeIds => wifeIds.size);
    const menWithTwoWives = wifeCounts.filter(count => count === 2).length;
    const menWithThreeWives = wifeCounts.filter(count => count === 3).length;

    // Tính toán Tình trạng sinh tử
    let deceasedCount = 0;
    let aliveCount = 0;
    allMembers.forEach(m => {
        if (isMemberDeceased(m)) deceasedCount++;
        else aliveCount++;
    });

    // Tính toán cho biểu đồ thế hệ
    const genCounts = allMembers.reduce((acc, m) => {
        // Chỉ tính các thế hệ hợp lệ (số dương) để biểu đồ hiển thị đúng thứ tự
        if (m.generation && !isNaN(m.generation) && m.generation > 0) {
            const gen = m.generation;
            acc[gen] = (acc[gen] || 0) + 1;
        }
        return acc;
    }, {});
    // Sắp xếp label theo giá trị số (1, 2, 3... 10, 11) thay vì string (1, 10, 11, 2...)
    const genLabels = Object.keys(genCounts).sort((a, b) => parseInt(a) - parseInt(b));
    const genData = genLabels.map(label => genCounts[label]);

    // Tính toán cho Phân bổ theo Phái
    const branchCounts = allMembers.reduce((acc, m) => {
        let b = m.branch;
        // Nếu branch là 0, trống hoặc null thì quy về '0' (Tổ khảo, Tổ thúc)
        if (!b || String(b).trim() === '' || String(b).trim() === '0') {
            b = '0';
        }
        acc[b] = (acc[b] || 0) + 1;
        return acc;
    }, {});
    const branchLabels = Object.keys(branchCounts).sort();

    // --- Cập nhật thẻ ---
    document.getElementById('totalMembers').innerText = total;
    document.getElementById('maleCount').innerText = males;
    document.getElementById('femaleCount').innerText = females;
    document.getElementById('generationCount').innerText = genLabels.length;
    document.getElementById('familyCount').innerText = families.size;
    document.getElementById('familiesWithBirthCount').innerText = familiesWithBirthInfo.size;
    document.getElementById('membersWithImageCount').innerText = membersWithImage;
    document.getElementById('membersWithFullBirthDateCount').innerText = membersWithFullBirthDate;
    document.getElementById('membersWithBirthYearCount').innerText = membersWithBirthYear;
    document.getElementById('membersWithBirthInfoCount').innerText = membersWithBirthInfo;
    document.getElementById('menWithTwoWivesCount').innerText = menWithTwoWives;
    document.getElementById('menWithThreeWivesCount').innerText = menWithThreeWives;
    document.getElementById('hvvdCount').innerText = hvvdCount;

    // --- Vẽ biểu đồ ---
    if (typeof Chart !== 'undefined') {
        Object.values(chartInstances).forEach(chart => chart.destroy());
        chartInstances = {};
    }
    const chartOptions = { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: 'top' } } };
    
    // Hiển thị danh sách Phân bố thế hệ (thay vì biểu đồ)
    const genListContainer = document.getElementById('gen-list-container');
    if (genListContainer) {
        if (genLabels.length === 0) {
            genListContainer.innerHTML = '<p style="text-align:center; color:#666; padding: 20px;">Chưa có dữ liệu.</p>';
        } else {
            let html = '<div style="display: flex; flex-wrap: wrap; gap: 8px;">';
            genLabels.forEach(label => {
                const count = genCounts[label];
                html += `<div class="dashboard-distribution-item dashboard-generation-item" onclick="showGenerationMembers('${label}')" style="background: #fff7ed; border: 1px solid #ffedd5; padding: 8px 12px; border-radius: 8px; display: flex; align-items: center; gap: 8px; font-size: 13px; flex: 1 0 auto; justify-content: center; box-shadow: 0 1px 2px rgba(0,0,0,0.05); cursor: pointer; transition: transform 0.15s ease, box-shadow 0.15s ease;" onmouseover="this.style.transform='translateY(-1px)'; this.style.boxShadow='0 4px 10px rgba(249,115,22,0.15)';" onmouseout="this.style.transform=''; this.style.boxShadow='0 1px 2px rgba(0,0,0,0.05)';">
                            <span class="dashboard-distribution-label" style="color: #9a3412; font-weight: 600; white-space: nowrap;">Đời thứ ${label}</span>
                            <span class="dashboard-distribution-count" style="background: #f97316; color: white; padding: 2px 8px; border-radius: 10px; font-size: 11px; font-weight: bold;">${count}</span>
                         </div>`;
            });
            html += '</div>';
            genListContainer.innerHTML = html;
        }
    }

    // Biểu đồ Thành phần
    const chartCompEl = document.getElementById('chartComp');
    if (typeof Chart !== 'undefined' && chartCompEl) chartInstances.comp = new Chart(chartCompEl, { type: 'doughnut', data: { labels: ['Huyết thống', 'Dâu/Rể'], datasets: [{ data: [coreMembers, spouses], backgroundColor: ['#ff1f1f', '#1683ff'] }] }, options: chartOptions });

    // Biểu đồ Tình trạng sinh tử
    const chartStatusEl = document.getElementById('chartStatus');
    if (typeof Chart !== 'undefined' && chartStatusEl) chartInstances.status = new Chart(chartStatusEl, { type: 'doughnut', data: { labels: ['Còn sống', 'Đã mất'], datasets: [{ data: [aliveCount, deceasedCount], backgroundColor: ['#10b981', '#9ca3af'] }] }, options: { ...chartOptions, plugins: { ...chartOptions.plugins, legend: { ...chartOptions.plugins.legend, reverse: true } } } });

    // Hiển thị danh sách Phân bổ theo Phái
    const branchListContainer = document.getElementById('branch-list-container');
    if (branchListContainer) {
        if (branchLabels.length === 0) {
            branchListContainer.innerHTML = '<p style="text-align:center; color:#666; padding: 20px;">Chưa có dữ liệu phái.</p>';
        } else {
            let html = '<div style="display: flex; flex-wrap: wrap; gap: 8px;">';
            const branchMap = { 
                '0': 'Tổ khảo',                                 
                '1': 'Phái Nhất', 
                '2': 'Phái Nhì', 
                '3': 'Phái Ba', 
                '4': 'Phái Bốn' 
            };
            
            branchLabels.forEach(label => {
                const count = branchCounts[label];
                // Lấy tên hiển thị, nếu không nằm trong 1-4 thì hiển thị nguyên gốc
                const displayName = branchMap[label] || (label === 'Gốc' ? 'Gốc' : `Phái ${label}`);
                
                html += `<div class="dashboard-distribution-item dashboard-branch-item" onclick="showBranchMembers('${label}')" style="background: #e0f2fe; border: 1px solid #bae6fd; padding: 8px 12px; border-radius: 8px; display: flex; align-items: center; gap: 8px; font-size: 13px; flex: 1 0 auto; justify-content: center; box-shadow: 0 1px 2px rgba(0,0,0,0.05); cursor: pointer; transition: transform 0.15s ease, box-shadow 0.15s ease;" onmouseover="this.style.transform='translateY(-1px)'; this.style.boxShadow='0 4px 10px rgba(2,132,199,0.12)';" onmouseout="this.style.transform=''; this.style.boxShadow='0 1px 2px rgba(0,0,0,0.05)';">
                            <span class="dashboard-distribution-label" style="color: #0369a1; font-weight: 600; white-space: nowrap;">${displayName}</span>
                            <span class="dashboard-distribution-count" style="background: #0284c7; color: white; padding: 2px 8px; border-radius: 10px; font-size: 11px; font-weight: bold;">${count}</span>
                         </div>`;
            });
            html += '</div>';
            branchListContainer.innerHTML = html;
        }
    }

    // --- Xử lý Sự kiện sắp tới ---
    const birthdaysContainer = document.getElementById('upcoming-birthdays');
    const deathAnnivsContainer = document.getElementById('upcoming-death-annivs');

    if (birthdaysContainer || deathAnnivsContainer) {
        const today = new Date();
        today.setHours(0, 0, 0, 0); // Reset giờ để so sánh chính xác
        const currentYear = today.getFullYear();
        const upcomingBirthdays = [];
        const upcomingDeathAnnivs = [];
        const checkDays = 30; // Số ngày kiểm tra trước
        const processedIds = new Set(); // FIX: Set để theo dõi và lọc trùng ID

        // Hàm parse ngày tháng từ chuỗi (hỗ trợ dd/mm/yyyy, dd-mm-yyyy)
        const parseDayMonth = (dateStr) => {
            if (!dateStr) return null;
            const str = String(dateStr).trim(); // FIX: Chuyển về chuỗi để tránh lỗi crash nếu dữ liệu là số
            
            // 1. Ưu tiên check format ISO: YYYY-MM-DD (để tránh nhầm năm thành ngày)
            const isoMatch = str.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})/);
            if (isoMatch) {
                return {
                    day: parseInt(isoMatch[3]),
                    month: parseInt(isoMatch[2]),
                    year: parseInt(isoMatch[1])
                };
            }

            // 2. Check format thường: DD/MM/YYYY
            const vnMatch = str.match(/^(\d{1,2})[\/\-](\d{1,2})(?:[\/\-](\d{4}))?/);
            if (vnMatch) {
                return {
                    day: parseInt(vnMatch[1]),
                    month: parseInt(vnMatch[2]),
                    year: vnMatch[3] ? parseInt(vnMatch[3]) : null
                };
            }
            return null;
        };

        allMembers.forEach(m => {
            // FIX: Nếu ID này đã được xử lý rồi thì bỏ qua ngay
            if (processedIds.has(String(m.id))) return;
            processedIds.add(String(m.id));

            // Xác định trạng thái sống/mất dựa trên dữ liệu
            // Nếu có death_date thì coi như đã mất. Nếu không, kiểm tra is_live (nếu có)
            const isDeceased = isMemberDeceased(m);
            const hasDeathDate = hasMemberDeathDate(m);

            // 1. Kiểm tra Sinh nhật (Chỉ áp dụng cho người còn sống)
            if (!isDeceased && m.birth_date) {
                const dm = parseDayMonth(m.birth_date);
                if (dm) checkEvent(m, dm, 'birthday', '🎂 Sinh nhật', upcomingBirthdays);
            }

            // 2. Kiểm tra Ngày giỗ (Chỉ áp dụng cho người đã mất có ngày mất)
            if (hasDeathDate) {
                checkLunarDeathAnniversary(m);
            }
        });

        function checkLunarDeathAnniversary(member) {
            const lunarCalendar = window.VietnameseLunarCalendar;
            if (!lunarCalendar?.solarToLunar || !lunarCalendar?.lunarToSolar) return;

            // Ưu tiên ngày giỗ được khai báo riêng; tiếp theo là ngày mất âm lịch.
            // Cuối cùng mới đọc ngày mất dạng chuỗi (kể cả tiền tố "ÂL").
            const explicitDay = Number(member.death_anniv_lunar_day || member.death_lunar_day);
            const explicitMonth = Number(member.death_anniv_lunar_month || member.death_lunar_month);
            const rawDeathDate = String(member.death_date || '')
                .replace(/^ÂL\\s*/i, '')
                .replace(/\\s*(?:âm lịch|dương lịch)$/i, '')
                .trim();
            const parsedDeathDate = parseDayMonth(rawDeathDate);
            const day = explicitDay >= 1 && explicitDay <= 30
                ? explicitDay : parsedDeathDate?.day;
            const month = explicitMonth >= 1 && explicitMonth <= 12
                ? explicitMonth : parsedDeathDate?.month;
            if (!(day >= 1 && day <= 30 && month >= 1 && month <= 12)) return;

            const isLeap = member.death_anniv_lunar_day
                ? Boolean(member.death_anniv_lunar_is_leap)
                : Boolean(member.death_lunar_is_leap);
            const deathYear = Number(member.death_lunar_year || parsedDeathDate?.year) || null;
            const todayLunar = lunarCalendar.solarToLunar(
                today.getDate(), today.getMonth() + 1, today.getFullYear()
            );
            if (!todayLunar) return;

            for (let lunarYear = todayLunar.year; lunarYear <= todayLunar.year + 2; lunarYear += 1) {
                if (deathYear && lunarYear <= deathYear) continue;

                let solarDate = lunarCalendar.lunarToSolar(day, month, lunarYear, isLeap);
                // Nếu năm đó không có tháng nhuận tương ứng, theo lệ ngày giỗ
                // chuyển về tháng thường cùng số thay vì làm mất ngày giỗ.
                if (!solarDate && isLeap) solarDate = lunarCalendar.lunarToSolar(day, month, lunarYear, false);
                if (!solarDate) continue;

                const eventDate = new Date(solarDate.year, solarDate.month - 1, solarDate.day);
                if (eventDate < today) continue;

                const diffTime = eventDate.getTime() - today.getTime();
                const diffDays = Math.round(diffTime / (1000 * 60 * 60 * 24));
                if (diffDays <= checkDays) {
                    upcomingDeathAnnivs.push({
                        member,
                        type: 'death_anniv',
                        label: '🕯️ Giỗ',
                        dateStr: `${day}/${month} âm lịch · ${solarDate.day}/${solarDate.month}/${solarDate.year} dương lịch`,
                        daysLeft: diffDays,
                        fullDate: eventDate
                    });
                }
                return; // Chỉ hiển thị một ngày giỗ gần nhất cho mỗi người.
            }
        }

        function checkEvent(member, { day, month }, type, label, targetList) {
            // Tạo ngày sự kiện trong năm nay
            let eventDate = new Date(currentYear, month - 1, day);
            
            // Nếu ngày này trong năm nay đã qua, xét năm sau
            if (eventDate < today) {
                eventDate.setFullYear(currentYear + 1);
            }

            // Tính khoảng cách ngày
            const diffTime = eventDate - today;
            const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

            if (diffDays >= 0 && diffDays <= checkDays) {
                targetList.push({
                    member: member,
                    type: type,
                    label: label,
                    dateStr: `${day}/${month}`,
                    daysLeft: diffDays,
                    fullDate: eventDate
                });
            }
        }

        // Hàm render danh sách
        const renderList = (container, list, emptyMsg) => {
            if (!container) return;
            
            list.sort((a, b) => a.daysLeft - b.daysLeft);

            if (list.length === 0) {
                container.innerHTML = `<p style="text-align:center; color:#666; padding: 20px;">${emptyMsg}</p>`;
                return;
            }

            let html = '<ul style="list-style: none; padding: 0; margin: 0;">';
            list.forEach(evt => {
                const timeText = evt.daysLeft === 0 ? '<span style="color:red; font-weight:bold;">Hôm nay</span>' : 
                                 evt.daysLeft === 1 ? '<span style="color:#e67e22; font-weight:bold;">Ngày mai</span>' : 
                                 `${evt.daysLeft} ngày nữa`;
                
                const bgColor = evt.type === 'birthday' ? '#ecfdf5' : '#f3f4f6'; // Xanh lá nhạt cho SN, Xám cho Giỗ
                const iconColor = evt.type === 'birthday' ? '#10b981' : '#6b7280';

                html += `
                <li style="padding: 12px; margin-bottom: 8px; background: ${bgColor}; border-radius: 8px; display: flex; justify-content: space-between; align-items: center; border-left: 4px solid ${iconColor};">
                    <div>
                        <div style="font-weight: 600; color: #374151;">${evt.label}: ${evt.member.full_name}</div>
                        <div style="font-size: 0.85em; color: #6b7280;">Ngày: ${evt.dateStr} (Đời thứ ${evt.member.generation})</div>
                    </div>
                    <div style="text-align: right; font-size: 0.9em;">
                        ${timeText}
                    </div>
                </li>`;
            });
            html += '</ul>';
            container.innerHTML = html;
        };

        // Render 2 danh sách
        renderList(birthdaysContainer, upcomingBirthdays, 'Không có sinh nhật nào sắp tới.');
        renderList(deathAnnivsContainer, upcomingDeathAnnivs, 'Không có ngày giỗ nào sắp tới.');
    }

}

async function loadRecentActivities(loadOlder = false) {
    const container = document.getElementById('recent-activities');
    if (!container) return;

    const activityList = container.querySelector('#activity-log-list');
    if (loadOlder && (!activityList || !activityCursor)) return;
    if (!loadOlder) {
        activityCursor = null;
        container.innerHTML = '<p style="text-align:center; color:#666; padding: 20px;">Đang tải...</p>';
    }

    const loadMoreButton = container.querySelector('#load-older-activities');
    if (loadMoreButton) {
        loadMoreButton.disabled = true;
        loadMoreButton.textContent = 'Đang tải...';
    }
    container.querySelector('#activity-load-error')?.remove();

    try {
        const token = localStorage.getItem('token');
        const params = new URLSearchParams({ t: String(Date.now()) });
        if (loadOlder && activityCursor) {
            params.set('before', activityCursor.before);
            params.set('beforeId', activityCursor.beforeId);
        }
        const res = await fetch(`${API_URL}/api/activities?${params}`, {
            headers: { 'Authorization': `Bearer ${token}` }
        });
        const data = await res.json();

        if (!data.success) {
            throw new Error(data.message || 'Không có dữ liệu hoạt động.');
        }

        if (!data.logs || data.logs.length === 0) {
            if (!loadOlder) {
                container.innerHTML = '<p style="text-align:center; color:#666; padding: 20px;">Chưa có hoạt động nào.</p>';
            } else {
                activityCursor = null;
                container.querySelector('#load-older-activities')?.remove();
            }
            return;
        }

        let html = loadOlder ? '' : '<ul id="activity-log-list" style="list-style: none; padding: 0; margin: 0;">';
        data.logs.forEach(log => {
            const date = new Date(log.created_at).toLocaleString('vi-VN');

            let icon = '📝';
            let colorClass = '#374151';
            if (log.action_type === 'create') { icon = '✅'; colorClass = '#059669'; }
            else if (log.action_type === 'update') { icon = '✏️'; colorClass = '#d97706'; }
            else if (log.action_type === 'delete') { icon = '🗑️'; colorClass = '#dc2626'; }

            const actorName = String(log.actor_name || 'Không rõ').toLowerCase() === 'admin'
                ? 'admin'
                : (log.actor_name || 'Không rõ');
            const description = String(log.description || '');
            const actorIncludedInDescription =
                description.toLocaleLowerCase('vi').startsWith(`${actorName} đã `.toLocaleLowerCase('vi'));

            let roleBadge = '<span style="background:#dbeafe; color:#0369a1; padding:2px 6px; border-radius:4px; font-size:0.75em;">Viewer</span>';
            if (log.actor_role === 'owner') {
                roleBadge = '<span style="background:#ede9fe; color:#6d28d9; padding:2px 6px; border-radius:4px; font-size:0.75em;">Owner</span>';
            } else if (log.actor_role === 'admin') {
                roleBadge = '<span style="background:#ffedd5; color:#c2410c; padding:2px 6px; border-radius:4px; font-size:0.75em;">Admin</span>';
            } else if (log.actor_role && log.actor_role.startsWith('branch_')) {
                roleBadge = `<span style="background:#f3e8ff; color:#7e22ce; padding:2px 6px; border-radius:4px; font-size:0.75em;">${getInputBranchDisplayName(log.actor_role.split('_')[1])}</span>`;
            }

            html += `
            <li style="padding: 12px; border-bottom: 1px solid #f0f0f0;">
                <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 8px; margin-bottom: 4px; min-width: 0;">
                    <span style="flex: 1 1 auto; min-width: 0; font-weight: 400; color: ${colorClass}; font-size: 0.95em; line-height: 1.5; word-break: break-word;">${icon} ${escapeManagedUserText(log.description || 'Hoạt động chưa có mô tả.')}</span>
                    <span style="flex: 0 0 auto; max-width: 72px; font-size: 0.75em; color: #9ca3af; text-align: right; line-height: 1.4; white-space: normal;">${date}</span>
                </div>
                <div style="font-size: 0.85em; color: #6b7280; display: flex; align-items: center; gap: 6px; flex-wrap: wrap; min-width: 0;">
                    <i class="fas fa-user" style="font-size: 0.8em;"></i> ${actorIncludedInDescription ? '' : escapeManagedUserText(actorName)} ${roleBadge}
                </div>
            </li>`;
        });
        if (loadOlder) {
            activityList.insertAdjacentHTML('beforeend', html);
        } else {
            html += '</ul>';
            container.innerHTML = html;
        }

        activityCursor = data.nextCursor;
        if (data.hasMore) {
            if (!container.querySelector('#load-older-activities')) {
                container.insertAdjacentHTML('beforeend', '<button id="load-older-activities" onclick="loadRecentActivities(true)" style="display:block; margin:12px auto; padding:8px 14px; border:1px solid #d1d5db; border-radius:6px; background:#fff; color:#374151; cursor:pointer;">Xem hoạt động cũ hơn</button>');
            }
        } else {
            container.querySelector('#load-older-activities')?.remove();
        }
    } catch (err) {
        console.error('Lỗi tải hoạt động:', err);
        if (loadOlder) {
            const message = document.createElement('p');
            message.id = 'activity-load-error';
            message.textContent = 'Không thể tải lịch sử hoạt động.';
            message.style.cssText = 'text-align:center; color:red; padding: 12px;';
            container.insertBefore(message, container.querySelector('#load-older-activities'));
        } else {
            container.innerHTML = '<p style="text-align:center; color:red; padding: 20px;">Không thể tải lịch sử hoạt động.</p>';
        }
    } finally {
        const button = container.querySelector('#load-older-activities');
        if (button) {
            button.disabled = false;
            button.textContent = 'Xem hoạt động cũ hơn';
        }
    }
}

async function loadVisitCount() {
    const el = document.getElementById('site-visit-count');
    if (!el) return;
    if (siteVisitCount !== null) {
        renderSiteVisitCount();
        return;
    }
    if (siteVisitCountLoading) return;
    siteVisitCountLoading = true;
    try {
        if (siteVisitIncrementPromise) {
            const incrementedCount = await siteVisitIncrementPromise;
            if (incrementedCount !== null) {
                siteVisitCount = incrementedCount;
                renderSiteVisitCount();
                return;
            }
        }
        const token = localStorage.getItem('token');
        const res = await fetch(`${API_URL}/api/stats/visit`, { headers: { 'Authorization': `Bearer ${token}` } });
        const data = await res.json();
        if (data.success) {
            siteVisitCount = data.count;
            renderSiteVisitCount();
        }
    } catch (e) {
        console.error('Lỗi tải lượt truy cập:', e);
    } finally {
        siteVisitCountLoading = false;
    }
}

function loadAppVersion() {
    const el = document.getElementById('app-version');
    if (!el || appVersionLoadPromise) return appVersionLoadPromise;

    appVersionLoadPromise = (async () => {
        try {
            const token = localStorage.getItem('token');
            const response = await fetch(`${API_URL}/api/version`, {
                headers: { Authorization: `Bearer ${token}` }
            });
            const data = await response.json();
            if (!response.ok || !data.success || typeof data.version !== 'string') {
                throw new Error(data.message || `HTTP ${response.status}`);
            }
            const isObservedVersion = data.source === 'observed';
            el.textContent = `${data.version}${isObservedVersion ? '*' : ''}`;
            el.title = data.warning || '';
            if (isObservedVersion && data.warning) {
                el.setAttribute('aria-label', `${data.version}. ${data.warning}`);
            } else {
                el.removeAttribute('aria-label');
            }
        } catch (error) {
            console.error('Lỗi tải phiên bản ứng dụng:', error);
            el.textContent = 'Không khả dụng';
            el.removeAttribute('title');
            el.removeAttribute('aria-label');
        }
    })();

    return appVersionLoadPromise;
}

function renderSiteVisitCount() {
    const el = document.getElementById('site-visit-count');
    if (el && siteVisitCount !== null) {
        el.innerText = siteVisitCount.toLocaleString('vi-VN');
    }
}

// Hàm xóa toàn bộ lịch sử hoạt động
async function clearActivities() {
    if (!confirm('⚠️ Bạn có chắc chắn muốn xóa toàn bộ lịch sử hoạt động không?\nHành động này không thể hoàn tác.')) return;

    try {
        const token = localStorage.getItem('token');
        const res = await fetch(`${API_URL}/api/activities`, {
            method: 'DELETE',
            headers: { 'Authorization': `Bearer ${token}` }
        });
        const data = await res.json();

        if (data.success) {
            loadRecentActivities(); // Tải lại danh sách (sẽ trống)
        } else {
            alert('❌ ' + (data.message || 'Lỗi khi xóa lịch sử'));
        }
    } catch (err) {
        console.error('Lỗi:', err);
        alert('❌ Lỗi kết nối server');
    }
}

// --- Back to Top Feature ---
window.addEventListener('scroll', () => {
    const btn = document.getElementById('btn-back-to-top');
    if (btn) {
        // Hiện nút khi cuộn xuống quá 300px
        if (document.body.scrollTop > 300 || document.documentElement.scrollTop > 300) {
            btn.classList.add('show');
        } else {
            btn.classList.remove('show');
        }
    }
});

function scrollToTop() {
    window.scrollTo({ top: 0, behavior: 'smooth' });
}

// ==========================================
// BỔ SUNG: CHỨC NĂNG TÌM KIẾM NÂNG CAO
// ==========================================

function createAdvancedSearchModal() { createMemberFilterPanel(); }
function openAdvancedSearchModal() { toggleMemberFilterPanel(true); }
function resetAdvancedSearch() {
    ['adv-gen','adv-branch','adv-gender','adv-status','adv-job','adv-address'].forEach(id => {
        const field = document.getElementById(id);
        if (field) field.value = '';
    });
    if (window.executeMemberSearch) window.executeMemberSearch();
}

// ==========================================
// BỔ SUNG: CHỨC NĂNG XEM CHI TIẾT BÀI VIẾT
// ==========================================

function prefetchPostDetails(postId) {
    const id = String(postId);
    if (postDetailsCache.has(id)) return postDetailsCache.get(id);

    const request = Promise.resolve()
        .then(() => fetch(`${API_URL}/api/posts/${encodeURIComponent(id)}`, {
            headers: getManagedUserAuthHeaders()
        }))
        .then(async res => {
            const data = await res.json();
            if (!res.ok || !data.success) {
                throw new Error(data.message || 'Server không tải được bài viết');
            }
            return data.post;
        })
        .catch(error => {
            if (postDetailsCache.get(id) === request) postDetailsCache.delete(id);
            console.error('Lỗi tải bài viết:', error);
            return null;
        });

    postDetailsCache.set(id, request);
    return request;
}

async function openViewPostModal(postId) {
    // Tạo modal nếu chưa có
    if (!document.getElementById('view-post-modal')) {
        const modalHtml = `
        <div id="view-post-modal" class="modal" style="display: none; position: fixed; z-index: 1000; left: 0; top: 0; width: 100%; height: 100%; overflow: auto; background-color: rgba(0,0,0,0.5);">
            <div class="modal-content view-post-dialog" style="background-color: #fff; margin: 5% auto; padding: 30px; border: none; width: 90%; max-width: 800px; border-radius: 12px; box-shadow: 0 10px 25px rgba(0,0,0,0.2);">
                <div class="view-post-sticky-header">
                    <div class="view-post-title-row" style="display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 15px;">
                        <h2 id="view-post-title" style="margin: 0; color: #1f2937; font-size: 24px;"></h2>
                        <button onclick="closeViewPostModal()" style="background: none; border: none; font-size: 24px; cursor: pointer; color: #6b7280;">&times;</button>
                    </div>
                    <div class="view-post-meta" style="margin-bottom: 20px; color: #6b7280; font-size: 14px; border-bottom: 1px solid #e5e7eb; padding-bottom: 10px;">
                        <span id="view-post-cat" style="background: #f3f4f6; padding: 4px 8px; border-radius: 4px; margin-right: 10px; font-weight: 600;"></span>
                        <span id="view-post-date"><i class="far fa-clock"></i> </span>
                    </div>
                </div>
                <div class="view-post-scroll-content">
                    <div id="view-post-image-container" style="margin-bottom: 20px; text-align: center; display: none;">
                        <img id="view-post-image" src="" alt="Ảnh bài viết" style="max-width: 100%; max-height: 400px; border-radius: 8px; box-shadow: 0 4px 6px rgba(0,0,0,0.1);">
                    </div>
                    <div id="view-post-content" style="line-height: 1.8; color: #374151; font-size: 16px; white-space: pre-wrap;"></div>
                </div>
            </div>
        </div>`;
        
        document.body.insertAdjacentHTML('beforeend', modalHtml);
    }

    const requestVersion = ++viewPostRequestVersion;
    const modal = document.getElementById('view-post-modal');
    const summary = postSummariesById.get(String(postId));
    if (summary) {
        document.getElementById('view-post-title').innerText = summary.title || '';
        const catMap = { announcement: 'Thông báo', event: 'Sự kiện', news: 'Tin tức', guide: 'Hướng dẫn' };
        document.getElementById('view-post-cat').innerText = catMap[summary.category] || summary.category || '';
        document.getElementById('view-post-date').innerHTML = `<i class="far fa-clock"></i> ${new Date(summary.created_at).toLocaleDateString('vi-VN')}`;
        document.getElementById('view-post-content').innerText = summary.content || '';
        if (summary.image) {
            document.getElementById('view-post-image').src = summary.image;
            document.getElementById('view-post-image-container').style.display = 'block';
        } else {
            document.getElementById('view-post-image-container').style.display = 'none';
        }
    } else {
        document.getElementById('view-post-title').innerText = 'Đang tải bài viết...';
        document.getElementById('view-post-content').innerText = 'Đang tải nội dung...';
        document.getElementById('view-post-image-container').style.display = 'none';
    }
    modal.style.display = 'block';

    const cachedRequest = postDetailsCache.get(String(postId)) || prefetchPostDetails(postId);
    if (cachedRequest) {
        const post = await cachedRequest;
        if (requestVersion !== viewPostRequestVersion || modal.style.display === 'none') return;
        if (!post) {
            if (!summary) {
                document.getElementById('view-post-title').innerText = 'Không thể tải bài viết';
                document.getElementById('view-post-content').innerText = 'Vui lòng kiểm tra kết nối và thử mở lại bài viết.';
            }
            return;
        }

        document.getElementById('view-post-title').innerText = post.title;
        const catMap = { announcement: 'Thông báo', event: 'Sự kiện', news: 'Tin tức', guide: 'Hướng dẫn' };
        document.getElementById('view-post-cat').innerText = catMap[post.category] || post.category;
        const date = new Date(post.created_at).toLocaleDateString('vi-VN');
        document.getElementById('view-post-date').innerHTML = `<i class="far fa-clock"></i> ${date}`;
        if (post.image) {
            document.getElementById('view-post-image').src = post.image;
            document.getElementById('view-post-image-container').style.display = 'block';
        }
        document.getElementById('view-post-content').innerText = post.content;
        return;
    }

    const token = localStorage.getItem('token');
    try {
        const res = await fetch(`${API_URL}/api/posts/${postId}`, { headers: { 'Authorization': `Bearer ${token}` } });
        const data = await res.json();
        
        if (requestVersion !== viewPostRequestVersion || modal.style.display === 'none') return;

        if (data.success) {
            const post = data.post;
            postDetailsCache.set(String(postId), Promise.resolve(post));
            document.getElementById('view-post-title').innerText = post.title;
            
            const catMap = { 'announcement': 'Thông báo', 'event': 'Sự kiện', 'news': 'Tin tức', 'guide': 'Hướng dẫn' };
            document.getElementById('view-post-cat').innerText = catMap[post.category] || post.category;
            
            const date = new Date(post.created_at).toLocaleDateString('vi-VN');
            document.getElementById('view-post-date').innerHTML = `<i class="far fa-clock"></i> ${date}`;
            
            const imgContainer = document.getElementById('view-post-image-container');
            const img = document.getElementById('view-post-image');
            
            if (post.image) {
                img.src = post.image;
                imgContainer.style.display = 'block';
            } else {
                imgContainer.style.display = 'none';
            }
            
            document.getElementById('view-post-content').innerText = post.content;
            
            document.getElementById('view-post-modal').style.display = 'block';
        } else {
            alert(data.message);
        }
    } catch (err) {
        console.error(err);
        alert('Lỗi tải bài viết');
    }
}

function closeViewPostModal() {
    viewPostRequestVersion++;
    const modal = document.getElementById('view-post-modal');
    if (modal) modal.style.display = 'none';
}

function renderFamilyPrintTab() {
    const container = document.getElementById('family-print-module');
    if (!container) return;

    container.innerHTML = `
        <section class="tree-section" style="max-width:1100px; margin:24px auto; padding:28px;">
            <h2 style="margin:0 0 10px; color:#7c2d12;">
                <i class="fas fa-scroll" style="margin-right:8px;"></i>Phả đồ truyền thống
            </h2>
            <p style="margin:0 0 18px; color:#4b5563; line-height:1.6;">
                Chọn phạm vi tất cả thành viên, theo phái hoặc theo đời; xuất thành một poster liên tục hoặc ghép từ nhiều tờ A0 ngang.
            </p>
            <div class="traditional-genealogy-primary-options" style="display:grid; grid-template-columns:repeat(auto-fit,minmax(210px,1fr)); gap:14px; margin-bottom:16px;">
                <label style="display:grid; gap:6px; color:#374151; font-weight:600;">
                    Phạm vi thành viên
                    <select id="traditional-genealogy-scope" class="form-control">
                        <option value="all">In tất cả</option>
                        <option value="branch">In theo phái</option>
                        <option value="generation">In theo đời</option>
                    </select>
                </label>
                <label id="traditional-genealogy-branch-control" hidden style="display:grid; gap:6px; color:#374151; font-weight:600;">
                    Chọn phái
                    <select id="traditional-genealogy-branch" class="form-control"></select>
                </label>
                <label id="traditional-genealogy-generation-control" hidden style="display:grid; gap:6px; color:#374151; font-weight:600;">
                    Chọn đời
                    <select id="traditional-genealogy-generation" class="form-control"></select>
                </label>
                <label style="display:grid; gap:6px; color:#374151; font-weight:600;">
                    Kiểu xuất
                    <select id="traditional-genealogy-mode" class="form-control">
                        <option value="continuous">Một poster liên tục</option>
                        <option value="tiles">Ghép nhiều tờ A0 ngang</option>
                    </select>
                </label>
                <label style="display:grid; gap:6px; color:#374151; font-weight:600;">
                    Font họ tên
                    <select id="traditional-genealogy-name-font" class="form-control">
                        <option value="serif">Noto Serif</option>
                        <option value="charm">Charm</option>
                        <option value="cormorant">Cormorant</option>
                        <option value="dancing">Dancing Script</option>
                        <option value="playfair">Playfair</option>
                    </select>
                </label>
                <label style="display:flex; align-items:center; gap:8px; color:#374151;">
                    <input type="checkbox" id="traditional-genealogy-years" checked>
                    Hiển thị năm sinh/mất
                </label>
                <label style="display:flex; align-items:center; gap:8px; color:#374151;">
                    <input type="checkbox" id="traditional-genealogy-generations" checked>
                    Hiển thị đời
                </label>
            </div>
            <div class="traditional-genealogy-decoration-options" style="display:flex; flex-wrap:wrap; gap:14px; margin-bottom:18px;">
                <label style="display:flex; align-items:center; gap:7px;"><input type="checkbox" id="traditional-genealogy-frame" checked> Viền trang</label>
                <label style="display:flex; align-items:center; gap:7px;"><input type="checkbox" id="traditional-genealogy-background" checked> Nền hoa văn</label>
                <label style="display:flex; align-items:center; gap:7px;">
                    Nền trang
                    <select id="traditional-genealogy-background-preset" class="form-control" style="width:auto;">
                        <option value="son-thuy-light">Sơn thủy sáng</option>
                        <option value="mai-light">Mai sáng</option>
                        <option value="sen-light">Sen sáng</option>
                        <option value="truc-light">Trúc sáng</option>
                        <option value="tung-nui-light">Tùng núi sáng</option>
                        <option value="nui-suong-light">Núi sương sáng</option>
                    </select>
                </label>
                <label style="display:flex; align-items:center; gap:7px;">
                    Họa tiết trang
                    <select id="traditional-genealogy-pattern" class="form-control" style="width:auto;">
                        <option value="clouds">Mây truyền thống</option>
                        <option value="temple">Đền miếu</option>
                        <option value="stars">Sao cổ</option>
                        <option value="none">Không dùng</option>
                    </select>
                </label>
                <label style="display:flex; align-items:center; gap:7px;"><input type="checkbox" id="traditional-genealogy-dragon" checked> Họa tiết rồng</label>
                <label style="display:flex; align-items:center; gap:7px;"><input type="checkbox" id="traditional-genealogy-hoanh-phi" checked> Hoành phi</label>
                <label style="display:flex; align-items:center; gap:7px;">
                    Hình nền chìm
                    <select id="traditional-genealogy-watermark" class="form-control" style="width:auto;">
                        <option value="phoenix">Phượng</option>
                        <option value="dragon">Rồng</option>
                        <option value="none">Không dùng</option>
                    </select>
                </label>
            </div>
            <div style="display:flex; flex-wrap:wrap; gap:10px;">
                <button type="button" id="btn-prepare-traditional-genealogy" class="btn-control" style="color:#0f766e;">
                    <i class="fas fa-search"></i> Kiểm tra bố cục
                </button>
                <button type="button" id="btn-export-traditional-genealogy" class="btn-control" style="color:#b91c1c;">
                    <i class="fas fa-file-pdf"></i> Xuất PDF
                </button>
            </div>
            <div id="traditional-genealogy-summary" role="status" aria-live="polite" style="margin-top:16px; color:#4b5563; white-space:pre-line;"></div>
            <ul id="traditional-genealogy-warnings" style="margin:8px 0 0; padding-left:22px; color:#92400e;"></ul>
        </section>
    `;
    initializeTraditionalGenealogyControls();
}

function initializeTraditionalGenealogyControls() {
    const preferenceKey = 'traditionalGenealogyPdfOptions';
    let traditionalExporterPromise = null;
    const getTraditionalExporter = () => {
        if (!traditionalExporterPromise) {
            const bundleUrl = new URL(
                '/js/traditional-genealogy-v2.bundle.js?v=20261207-artwork-outside-svg-v4',
                window.location.origin
            );
            traditionalExporterPromise = import(bundleUrl.href);
        }
        return traditionalExporterPromise;
    };
    const getMemberExportSignature = members => JSON.stringify(
        (Array.isArray(members) ? members : []).map(member => ({
            id: member?.id ?? null,
            full_name: member?.full_name ?? '',
            gender: member?.gender ?? '',
            fid: member?.fid ?? null,
            mid: member?.mid ?? null,
            pid: member?.pid ?? null,
            generation: member?.generation ?? null,
            order: member?.order ?? null,
            branch: member?.branch ?? '',
            birth_date: member?.birth_date ?? '',
            death_date: member?.death_date ?? '',
            is_live: member?.is_live ?? null
        }))
    );
    const scopeSelect = document.getElementById('traditional-genealogy-scope');
    const branchSelect = document.getElementById('traditional-genealogy-branch');
    const generationSelect = document.getElementById('traditional-genealogy-generation');
    const branchControl = document.getElementById('traditional-genealogy-branch-control');
    const generationControl = document.getElementById('traditional-genealogy-generation-control');
    const mode = document.getElementById('traditional-genealogy-mode');
    const years = document.getElementById('traditional-genealogy-years');
    const generations = document.getElementById('traditional-genealogy-generations');
    const frame = document.getElementById('traditional-genealogy-frame');
    const background = document.getElementById('traditional-genealogy-background');
    const dragon = document.getElementById('traditional-genealogy-dragon');
    const hoanhPhi = document.getElementById('traditional-genealogy-hoanh-phi');
    const watermark = document.getElementById('traditional-genealogy-watermark');
    const backgroundPreset = document.getElementById('traditional-genealogy-background-preset');
    const nameFont = document.getElementById('traditional-genealogy-name-font');
    const pattern = document.getElementById('traditional-genealogy-pattern');
    const prepareButton = document.getElementById('btn-prepare-traditional-genealogy');
    const exportButton = document.getElementById('btn-export-traditional-genealogy');
    const summary = document.getElementById('traditional-genealogy-summary');
    const warningList = document.getElementById('traditional-genealogy-warnings');
    const optionControls = [
        scopeSelect, branchSelect, generationSelect,
        mode, years, generations, frame, background, dragon, hoanhPhi, watermark,
        backgroundPreset, nameFont, pattern
    ];
    if (!scopeSelect || !branchSelect || !generationSelect || !mode
        || !prepareButton || !exportButton || !summary || !warningList) return;

    let prepared = null;
    const normalizeBranch = value => {
        const branch = String(value ?? '').trim();
        return !branch || branch === '0' || branch.toLowerCase() === 'gốc' ? '0' : branch;
    };
    const populateScopeOptions = () => {
        const previousBranch = branchSelect.value;
        const previousGeneration = generationSelect.value;
        const branches = [...new Set((Array.isArray(allMembers) ? allMembers : [])
            .map(member => normalizeBranch(member?.branch))
            .filter(branch => branch !== '0'))]
            .sort((first, second) => first.localeCompare(second, 'vi', { numeric: true }));
        const availableGenerations = [...new Set((Array.isArray(allMembers) ? allMembers : [])
            .map(member => Number(member?.generation))
            .filter(generation => Number.isInteger(generation) && generation > 0))]
            .sort((first, second) => first - second);

        branchSelect.replaceChildren(new Option('Chọn phái', ''));
        branches.forEach(branch => {
            const label = /^\d+$/.test(branch) ? getBranchDisplayName(branch) : branch;
            branchSelect.add(new Option(label, branch));
        });
        branchSelect.value = branches.includes(previousBranch) ? previousBranch : (branches[0] || '');

        generationSelect.replaceChildren(new Option('Chọn đời', ''));
        availableGenerations.forEach(generation => {
            generationSelect.add(new Option(`Đời thứ ${generation}`, String(generation)));
        });
        generationSelect.value = availableGenerations.some(generation =>
            String(generation) === previousGeneration
        ) ? previousGeneration : String(availableGenerations[0] || '');

        const branchOption = scopeSelect.querySelector('option[value="branch"]');
        const generationOption = scopeSelect.querySelector('option[value="generation"]');
        if (branchOption) branchOption.disabled = branches.length === 0;
        if (generationOption) generationOption.disabled = availableGenerations.length === 0;
    };
    const updateScopeControls = () => {
        if (branchControl) branchControl.hidden = scopeSelect.value !== 'branch';
        if (generationControl) generationControl.hidden = scopeSelect.value !== 'generation';
    };
    populateScopeOptions();
    try {
        const saved = JSON.parse(localStorage.getItem(preferenceKey) || '{}');
        if (saved.scope === 'all'
            || (saved.scope === 'branch' && !scopeSelect.querySelector('option[value="branch"]')?.disabled)
            || (saved.scope === 'generation' && !scopeSelect.querySelector('option[value="generation"]')?.disabled)) {
            scopeSelect.value = saved.scope;
        }
        if (Array.from(branchSelect.options).some(option => option.value === saved.branch)) {
            branchSelect.value = saved.branch;
        }
        if (Array.from(generationSelect.options).some(option => option.value === String(saved.generation))) {
            generationSelect.value = String(saved.generation);
        }
        if (saved.mode === 'continuous' || saved.mode === 'tiles') mode.value = saved.mode;
        if (typeof saved.years === 'boolean') years.checked = saved.years;
        if (typeof saved.generations === 'boolean') generations.checked = saved.generations;
        if (typeof saved.frame === 'boolean') frame.checked = saved.frame;
        if (typeof saved.background === 'boolean') background.checked = saved.background;
        if (typeof saved.dragon === 'boolean') dragon.checked = saved.dragon;
        if (typeof saved.hoanhPhi === 'boolean') hoanhPhi.checked = saved.hoanhPhi;
        if (['phoenix', 'dragon', 'none'].includes(saved.watermark)) watermark.value = saved.watermark;
        if (['son-thuy-light', 'mai-light', 'sen-light', 'truc-light', 'tung-nui-light', 'nui-suong-light'].includes(saved.backgroundPreset)) {
            backgroundPreset.value = saved.backgroundPreset;
        }
        if (['serif', 'charm', 'cormorant', 'dancing', 'playfair'].includes(saved.nameFont)) {
            nameFont.value = saved.nameFont;
        }
        if (['clouds', 'temple', 'stars', 'none'].includes(saved.pattern)) {
            pattern.value = saved.pattern;
        }
    } catch (error) {
        console.warn('Không thể đọc tùy chọn phả đồ đã lưu:', error);
    }
    updateScopeControls();

    const readOptions = () => ({
        scope: scopeSelect.value,
        branch: branchSelect.value,
        generation: generationSelect.value,
        mode: mode.value,
        years: years.checked,
        generations: generations.checked,
        frame: frame.checked,
        background: background.checked,
        dragon: dragon.checked,
        hoanhPhi: hoanhPhi.checked,
        watermark: watermark.value,
        backgroundPreset: backgroundPreset.value,
        nameFont: nameFont.value,
        pattern: pattern.value
    });
    const saveOptions = options => {
        try {
            localStorage.setItem(preferenceKey, JSON.stringify(options));
        } catch (error) {
            console.warn('Không thể lưu tùy chọn phả đồ:', error);
        }
    };
    const invalidatePreview = () => {
        prepared = null;
        exportButton.disabled = false;
        summary.textContent = 'Tùy chọn đã thay đổi. Hãy kiểm tra lại bố cục trước khi xuất PDF.';
        warningList.replaceChildren();
        saveOptions(readOptions());
    };

    scopeSelect.addEventListener('change', updateScopeControls);
    optionControls.forEach(control => {
        control.addEventListener('change', invalidatePreview);
    });
    const prepareLayout = async () => {
        const options = readOptions();
        saveOptions(options);
        prepareButton.disabled = true;
        exportButton.disabled = true;
        summary.textContent = 'Đang kiểm tra dữ liệu và bố trí thành viên…';
        warningList.replaceChildren();
        try {
            if (!Array.isArray(allMembers) || allMembers.length === 0) {
                throw new Error('Chưa có dữ liệu thành viên để tạo phả đồ.');
            }
            const engineUrl = new URL(
                '/js/traditional-genealogy-v2/index.mjs?v=20261207-hoanhphi-verified-v3',
                window.location.origin
            );
            const engine = await import(engineUrl.href);
            const exportMembers = engine.filterMembersForTraditionalScope(allMembers, options);
            if (!exportMembers.length) throw new Error('Không có thành viên trong phạm vi đã chọn.');
            const selectedBranchName = branchSelect.selectedOptions[0]?.textContent || options.branch;
            const branchTitle = options.scope === 'branch'
                ? 'HỌ LÊ CÔNG'
                : '';
            const document = engine.buildTraditionalGenealogyDocument(exportMembers, {
                branchTitle,
                display: {
                    birthYear: options.years,
                    deathYear: options.years,
                    generation: options.generations
                },
                decoration: {
                    frame: options.frame,
                    background: options.background,
                    dragon: options.dragon,
                    hoanhPhi: options.hoanhPhi,
                    watermark: options.watermark,
                    backgroundPreset: options.backgroundPreset,
                    nameFont: options.nameFont,
                    pattern: options.pattern
                }
            });
            const integrity = document.integrity;
            const plan = integrity.allSourceMembersHaveCards
                ? (options.mode === 'tiles'
                    ? engine.createA0TilePlan(document)
                    : engine.createContinuousPosterPlan(document))
                : null;
            prepared = {
                document,
                plan,
                options,
                members: exportMembers,
                membersSignature: getMemberExportSignature(allMembers)
            };
            const { layout } = document;
            const scopeDescription = options.scope === 'branch'
                ? `Phái ${selectedBranchName} (kèm tổ tiên)`
                : options.scope === 'generation'
                    ? `Đời thứ ${options.generation} (kèm vợ/chồng)`
                    : 'Tất cả thành viên';
            const planDescription = !plan
                ? 'không thể tạo kế hoạch xuất do dữ liệu chưa hợp lệ'
                : plan.mode === 'tiles'
                    ? `${plan.grid.pageCount} tờ A0 ngang (${plan.grid.columns} cột × ${plan.grid.rows} hàng)`
                    : `poster ${Math.round(plan.page.widthMm)} × ${Math.round(plan.page.heightMm)} mm${plan.page.scale < 1 ? ` (thu tỷ lệ còn ${Math.round(plan.page.scale * 100)}%)` : ''}`;
            summary.textContent = integrity.allSourceMembersHaveCards
                ? `${integrity.cardCount} ô thành viên • ${scopeDescription} • ${layout.stats.generationCount} thế hệ • ${planDescription}`
                : `Không thể xuất an toàn: ${integrity.cardCount}/${integrity.sourceMemberCount} bản ghi có ô. Hãy xử lý ID thiếu/trùng hoặc bản ghi không hợp lệ.`;
            document.layout.warnings.slice(0, 30).forEach(warning => {
                const item = window.document.createElement('li');
                item.textContent = warning.message;
                warningList.appendChild(item);
            });
            if (document.layout.warnings.length > 30) {
                const remainingWarnings = window.document.createElement('li');
                remainingWarnings.textContent = `Còn ${document.layout.warnings.length - 30} cảnh báo khác.`;
                warningList.appendChild(remainingWarnings);
            }
            if (!integrity.allSourceMembersHaveCards) {
                const integrityItem = window.document.createElement('li');
                integrityItem.textContent = `ID trùng: ${integrity.duplicateIds.length}; thiếu ID: ${integrity.missingIdCount}; bản ghi không hợp lệ: ${integrity.invalidRecordCount}.`;
                warningList.appendChild(integrityItem);
            }
            if (plan?.mode === 'continuous' && plan.page.scale < 1) {
                const scaleItem = window.document.createElement('li');
                scaleItem.textContent = `Poster lớn hơn giới hạn một trang PDF và sẽ được thu tỷ lệ đồng đều còn ${Math.round(plan.page.scale * 100)}% để xuất liên tục.`;
                warningList.appendChild(scaleItem);
            }
            exportButton.disabled = !integrity.allSourceMembersHaveCards;
            return true;
        } catch (error) {
            prepared = null;
            exportButton.disabled = false;
            summary.textContent = `Không thể kiểm tra phả đồ: ${error.message}`;
            console.error('Không thể bố trí phả đồ truyền thống:', error);
            return false;
        } finally {
            prepareButton.disabled = false;
        }
    };
    prepareButton.addEventListener('click', prepareLayout);
    exportButton.addEventListener('click', async () => {
        // Safari trên iPhone/iPad không xử lý ổn định liên kết tải xuống blob: có download.
        // Mở tab đồng bộ ngay trong thao tác chạm, sau đó điều hướng tab tới PDF khi tạo xong.
        const isAppleMobileBrowser = /iPad|iPhone|iPod/.test(navigator.userAgent)
            || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
        let pdfPreviewWindow = null;
        if (isAppleMobileBrowser) {
            pdfPreviewWindow = window.open('about:blank', '_blank');
            if (pdfPreviewWindow) {
                try {
                    pdfPreviewWindow.document.title = 'Đang tạo PDF phả đồ';
                    pdfPreviewWindow.document.body.textContent = 'Đang tạo tệp PDF, vui lòng chờ…';
                } catch (error) {
                    console.warn('Không thể hiển thị trạng thái tạo PDF:', error);
                }
            }
        }
        if (!prepared || prepared.membersSignature !== getMemberExportSignature(allMembers)) {
            const ready = await prepareLayout();
            if (!ready || !prepared?.plan || exportButton.disabled) {
                if (pdfPreviewWindow && !pdfPreviewWindow.closed) pdfPreviewWindow.close();
                return;
            }
        }
        if (!prepared?.plan || exportButton.disabled) return;
        const exportPrepared = prepared;
        exportButton.disabled = true;
        prepareButton.disabled = true;
        optionControls.forEach(control => {
            control.disabled = true;
        });
        const originalLabel = exportButton.innerHTML;
        exportButton.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Đang tạo PDF…';
        try {
            const exporter = await getTraditionalExporter();
            if (prepared !== exportPrepared
                || exportPrepared.membersSignature !== getMemberExportSignature(allMembers)) {
                throw new Error('Dữ liệu đã thay đổi. Hãy kiểm tra lại bố cục trước khi xuất.');
            }
            const blob = await exporter.createTraditionalGenealogyPdfBlob(
                exportPrepared.document,
                exportPrepared.plan
            );
            if (exportPrepared.membersSignature !== getMemberExportSignature(allMembers)) {
                throw new Error('Dữ liệu thành viên đã thay đổi trong lúc tạo PDF; vui lòng kiểm tra và xuất lại.');
            }
            const downloadUrl = URL.createObjectURL(blob);
            const fileName = `PhaDo_TruyenThong_${new Date().toISOString().slice(0, 10)}.pdf`;
            if (isAppleMobileBrowser) {
                if (pdfPreviewWindow && !pdfPreviewWindow.closed) {
                    // Mở PDF trực tiếp thay vì dùng <a download="..."> với blob: URL.
                    pdfPreviewWindow.location.replace(downloadUrl);
                } else {
                    // Trường hợp iOS chặn tab mới: điều hướng tab hiện tại tới PDF để người dùng vẫn lưu được.
                    window.location.assign(downloadUrl);
                }
                // Giữ blob URL đủ lâu để Safari tải và hiển thị PDF dung lượng lớn.
                window.setTimeout(() => URL.revokeObjectURL(downloadUrl), 5 * 60_000);
                showToast('Đã tạo PDF. Dùng nút Chia sẻ của Safari để lưu vào Tệp.', 'success');
            } else {
                const link = window.document.createElement('a');
                link.href = downloadUrl;
                link.download = fileName;
                window.document.body.appendChild(link);
                link.click();
                link.remove();
                window.setTimeout(() => URL.revokeObjectURL(downloadUrl), 60_000);
                showToast('Đã tạo PDF phả đồ truyền thống.', 'success');
            }
        } catch (error) {
            if (pdfPreviewWindow && !pdfPreviewWindow.closed) pdfPreviewWindow.close();
            console.error('Không thể xuất PDF phả đồ truyền thống:', error);
            alert(`Không thể xuất PDF phả đồ truyền thống: ${error.message}`);
        } finally {
            prepareButton.disabled = false;
            optionControls.forEach(control => {
                control.disabled = false;
            });
            exportButton.disabled = !prepared || prepared !== exportPrepared
                || exportPrepared.membersSignature !== getMemberExportSignature(allMembers);
            exportButton.innerHTML = originalLabel;
        }
    });
}

async function openGenealogyPdfOptionsModal() {
    const previousModal = document.getElementById('genealogy-pdf-options-modal');
    if (previousModal) previousModal.remove();

    try {
        const helper = await import(new URL(
            '/js/pdf-clan-book-options.mjs?v=20261202-clan-export-metadata',
            window.location.origin
        ).href);
        const savedContentResponse = await requestClanBookContent();
        const savedContent = savedContentResponse.content;
        const defaults = helper.normalizeClanBookOptions({
            preface: savedContent.preface,
            history: savedContent.history,
            ngoai_pha: savedContent.ngoai_pha,
            phu_khao: savedContent.phu_khao,
            familyName: savedContent.family_name,
            location: savedContent.origin_place,
            compiledYear: savedContent.compiled_year,
            ancestralHall: savedContent.ancestral_hall,
            ancestorAnniversary: savedContent.ancestor_anniversary,
            chiefName: savedContent.chief_name,
            compilers: savedContent.compilers
        });
        const modal = document.createElement('div');
        modal.id = 'genealogy-pdf-options-modal';
        modal.className = 'clan-book-export-backdrop';
        modal.innerHTML = `
            <section class="clan-book-export-dialog" role="dialog" aria-modal="true" aria-label="Tùy chọn xuất PDF gia phả">
                <header class="clan-book-export-header clan-book-export-header-compact">
                    <button type="button" class="clan-book-export-close" data-close aria-label="Đóng">×</button>
                </header>
                <form id="clan-book-export-form">
                    <fieldset class="clan-book-export-options">
                        <legend>Nội dung xuất</legend>
                        <label><input type="checkbox" name="includeCover"> Bìa</label>
                        <label><input type="checkbox" name="includeContents"> Mục lục</label>
                        <label><input type="checkbox" name="includeIntroduction"> Lời nói đầu, phả ký, ngoại phả, phụ khảo</label>
                        <label><input type="checkbox" name="includeStatistics"> Thống kê</label>
                        <label><input type="checkbox" name="includeTree"> Sơ đồ phả hệ</label>
                        <label><input type="checkbox" name="includeFolderTree"> Cây thư mục</label>
                        <label><input type="checkbox" name="includeRegister"> Phả hệ theo đời</label>
                        <label><input type="checkbox" name="includeSpouses"> Dâu và rể</label>
                        <label><input type="checkbox" name="includeProfiles"> Hồ sơ thành viên</label>
                        <label><input type="checkbox" name="includeAppendix"> Phụ lục người đã khuất</label>
                        <label><input type="checkbox" name="includeImages"> Ảnh trong hồ sơ</label>
                        <label><input type="checkbox" name="showPageNumbers"> Số trang</label>
                    </fieldset>
                    <div class="clan-book-export-fields">
                        <label>Khổ sơ đồ cây<select name="paperSize"><option value="A4">A4</option><option value="A3">A3</option></select></label>
                        <label>Sơ đồ cây<select name="treeLayout"><option value="single">Một trang lớn chứa cả cây (mặc định)</option><option value="paged">Tách nhiều trang A4 theo đời</option></select></label>
                        <label data-tree-density>Mật độ sơ đồ<select name="treeDensity"><option value="readable">Thoáng, dễ đọc</option><option value="balanced">Cân bằng</option><option value="compact">Gọn, ít trang</option></select></label>
                        <label>Font chữ<select name="font"><option value="serif">Noto Serif</option><option value="sans">Be Vietnam Pro</option></select></label>
                        <label>Hình nền mờ<select name="watermark"><option value="phoenix">Phượng</option><option value="dragon">Rồng</option><option value="none">Không dùng hình nền</option></select></label>
                        <label>Nền trang<select name="backgroundPreset"><option value="son-thuy-light">Sơn thủy sáng</option><option value="mai-light">Mai sáng</option><option value="sen-light">Sen sáng</option><option value="truc-light">Trúc sáng</option><option value="tung-nui-light">Tùng núi sáng</option><option value="nui-suong-light">Núi sương sáng</option></select></label>
                        <label>Họa tiết trang<select name="pattern"><option value="clouds">Mây truyền thống</option><option value="temple">Đền miếu</option><option value="stars">Sao cổ</option><option value="none">Không dùng</option></select></label>
                        <label class="clan-book-export-wide"><input type="checkbox" name="treeUnlinked"> Kèm thành viên chưa gắn vào cây</label>
                        <input type="hidden" name="familyName">
                        <input type="hidden" name="location">
                        <input type="hidden" name="compiledYear">
                    </div>
                    <footer class="clan-book-export-footer">
                        <span>Thông tin liên hệ cá nhân không được đưa vào PDF.</span>
                        <div><button type="button" class="btn-control" data-close>Hủy</button><button type="submit" class="btn-control clan-book-export-submit"><i class="fas fa-file-pdf"></i> Tạo PDF</button></div>
                    </footer>
                </form>
            </section>`;

        const form = modal.querySelector('#clan-book-export-form');
        const treeDensityField = form.querySelector('[data-tree-density]');
        const updateTreeDensityVisibility = () => {
            treeDensityField.hidden = form.elements.namedItem('treeLayout').value !== 'paged';
        };
        Object.entries(defaults).forEach(([key, value]) => {
            const control = form.elements.namedItem(key);
            if (!control) return;
            if (control.type === 'checkbox') control.checked = value;
            else control.value = value;
        });
        form.elements.namedItem('treeLayout').addEventListener('change', updateTreeDensityVisibility);
        updateTreeDensityVisibility();
        modal.querySelectorAll('[data-close]').forEach(button => {
            button.addEventListener('click', () => modal.remove());
        });
        modal.addEventListener('click', event => {
            if (event.target === modal) modal.remove();
        });
        form.addEventListener('submit', event => {
            event.preventDefault();
            const options = {};
            Object.keys(defaults).forEach(key => {
                const control = form.elements.namedItem(key);
                if (control) options[key] = control.type === 'checkbox' ? control.checked : control.value;
            });
            modal.remove();
            downloadConfiguredGenealogyPDF(options);
        });
        document.body.appendChild(modal);
        form.elements.namedItem('paperSize').focus();
    } catch (error) {
        console.error('Không thể mở tùy chọn PDF gia phả:', error);
        alert(`Không thể mở tùy chọn PDF gia phả: ${error.message}`);
    }
}

function printRenderedGenealogyBook() {
    if (!isAdmin()) return;
    const book = document.getElementById('book-tab');
    const pages = Array.from(book?.querySelectorAll(
        '[data-book-print-role="cover"], [data-book-print-role="cover-lining"], [data-book-print-role="content"]'
    ) || []);
    if (!pages.length) {
        alert('Chưa có trang Sổ gia phả để in. Hãy mở lại tab Sổ gia phả rồi thử lại.');
        return;
    }

    const pageWidth = Math.max(1, Math.round(pages[0].offsetWidth || 450));
    const pageHeight = Math.max(1, Math.round(pages[0].offsetHeight || 650));
    const printWindow = window.open('', '_blank');
    if (!printWindow) {
        alert('Trình duyệt đã chặn cửa sổ in. Hãy cho phép cửa sổ bật lên để lưu sổ gia phả thành PDF.');
        return;
    }

    const pageMarkup = pages.map((page, index) => {
        const clone = page.cloneNode(true);
        clone.querySelectorAll('.book-member-edit, .icon-next, button').forEach(element => element.remove());
        [clone, ...clone.querySelectorAll('*')].forEach(element => {
            Array.from(element.attributes).forEach(attribute => {
                if (attribute.name.toLowerCase().startsWith('on')) element.removeAttribute(attribute.name);
            });
        });
        const pageClasses = Array.from(page.closest('.page')?.classList || [])
            .filter(className => ['page', '-left', '-right'].includes(className))
            .join(' ');
        return `<div class="book-pdf-sheet ${pageClasses}" data-page="${index + 1}">${clone.outerHTML}</div>`;
    }).join('');

    let printStarted = false;
    const printReady = async () => {
        if (printStarted) return;
        printStarted = true;
        try {
            if (printWindow.document.fonts?.ready) await printWindow.document.fonts.ready;
            pages.forEach((page, index) => {
                const clone = printWindow.document.querySelector(
                    `.book-pdf-sheet[data-page="${index + 1}"] .notebook-page`
                );
                if (clone) clone.scrollTop = page.scrollTop;
            });
            printWindow.addEventListener('afterprint', () => printWindow.close(), { once: true });
            printWindow.focus();
            printWindow.print();
        } catch (error) {
            console.error('Không thể chuẩn bị các trang Sổ gia phả để in:', error);
            alert(`Không thể chuẩn bị PDF Sổ gia phả: ${error.message}`);
            printWindow.close();
        }
    };

    printWindow.addEventListener('load', printReady, { once: true });
    printWindow.document.open();
    printWindow.document.write(`<!doctype html>
        <html lang="vi">
        <head>
            <meta charset="utf-8">
            <meta name="viewport" content="width=device-width, initial-scale=1">
            <title>Sổ gia phả</title>
            <link rel="stylesheet" href="${window.location.origin}/style.css">
            <style>
                @page { size: ${pageWidth}px ${pageHeight + 4}px; margin: 0; }
                html, body { width: ${pageWidth}px; margin: 0; padding: 0; }
                body { -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
                #book-tab { width: ${pageWidth}px; margin: 0; padding: 0; background: transparent; }
                .book-pdf-sheet {
                    position: relative;
                    width: ${pageWidth}px;
                    height: ${pageHeight}px;
                    box-sizing: border-box;
                    margin: 0;
                    overflow: hidden;
                    break-inside: avoid;
                    break-after: page;
                    background: #f4ecd8;
                }
                .book-pdf-sheet:last-child { break-after: auto; }
                .book-pdf-sheet > .page-content {
                    width: ${pageWidth}px !important;
                    height: ${pageHeight}px !important;
                    box-sizing: border-box;
                }
                .book-pdf-sheet .notebook-page { overflow: hidden !important; }
                .book-member-edit, .icon-next { display: none !important; }
            </style>
        </head>
        <body><main id="book-tab">${pageMarkup}</main></body>
        </html>`);
    printWindow.document.close();
        const stylesheet = printWindow.document.querySelector('link[rel="stylesheet"]');
        if (stylesheet) {
            stylesheet.addEventListener('load', printReady, { once: true });
            stylesheet.addEventListener('error', () => {
                printStarted = true;
                alert('Không tải được kiểu trình bày trang Sổ gia phả để in.');
                printWindow.close();
            }, { once: true });
        } else {
            printReady();
        }
}

async function downloadConfiguredGenealogyPDF(options = {}) {
    const downloadButton = document.getElementById('btn-download-tree');
    const originalButtonHtml = downloadButton?.innerHTML;
    if (!window.__clanBookExporterPromise) {
        window.__clanBookExporterPromise = null;
    }
    if (downloadButton) {
        downloadButton.disabled = true;
        downloadButton.innerHTML = '<i class="fas fa-spinner fa-spin"></i>';
    }

    try {
        const bundleUrl = new URL(
            '/js/clan-book-pdf-export.esm-v4.bundle.js?v=20261203-local-cloud-margin',
            window.location.origin
        );
        window.__clanBookExporterPromise = window.__clanBookExporterPromise
            || import(bundleUrl.href);
        const exporter = await window.__clanBookExporterPromise;
        const createPdf = typeof exporter.createClanBookPdfBlob === 'function'
            ? exporter.createClanBookPdfBlob
            : (typeof exporter.default === 'function'
                ? exporter.default
                : null);
        if (!createPdf) {
            throw new Error('Module PDF sổ gia phả không cung cấp hàm tạo PDF.');
        }
        const pdfBlob = await createPdf(allMembers, options);
        const downloadUrl = URL.createObjectURL(pdfBlob);
        const link = document.createElement('a');
        link.href = downloadUrl;
        link.download = `GiaPha_PDF_${new Date().toISOString().slice(0, 10)}.pdf`;
        document.body.appendChild(link);
        link.click();
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(downloadUrl), 60_000);
    } catch (error) {
        console.error('Không thể xuất PDF gia phả:', error);
        alert(`Không thể xuất PDF gia phả: ${error.message}`);
    } finally {
        if (downloadButton?.isConnected) {
            downloadButton.disabled = false;
            if (originalButtonHtml !== undefined) downloadButton.innerHTML = originalButtonHtml;
        }
    }
}

// --- BỔ SUNG: Hàm hiển thị thông báo Toast (Fix lỗi showToast is not defined) ---
function showToast(message, type = 'success') {
    let container = document.getElementById('toast-container');
    if (!container) {
        container = document.createElement('div');
        container.id = 'toast-container';
        document.body.appendChild(container);
    }

    const toast = document.createElement('div');
    toast.className = `toast toast-${type}`;
    
    let icon = '<i class="fas fa-info-circle"></i>';
    if (type === 'success') icon = '<i class="fas fa-check-circle"></i>';
    if (type === 'error') icon = '<i class="fas fa-exclamation-triangle"></i>';

    toast.innerHTML = `${icon} <span>${message}</span>`;
    
    container.appendChild(toast);

    // Trigger reflow để kích hoạt transition
    void toast.offsetWidth; 
    
    toast.classList.add('show');

    setTimeout(() => {
        toast.classList.remove('show');
        setTimeout(() => {
            if (container.contains(toast)) {
                container.removeChild(toast);
            }
        }, 300);
    }, 3000);
}

/* ==========================================================
   8. LOGIC TAB PHẢ HỆ (LINEAGE)
========================================================== */

function renderGenealogyTab() {
    const container = document.getElementById('genealogy-tab');
    if (!container) return;

    renderGenealogyView();
}

function renderGenealogyView() {
    const container = document.getElementById('genealogy-tab');
    if (!container) return;

    if (!container.querySelector('.lineage-container')) {
        container.innerHTML = `
            <section class="relationship-finder" aria-labelledby="relationship-finder-title">
                <div class="relationship-finder-heading">
                    <div>
                        <h2 id="relationship-finder-title"><i class="fas fa-project-diagram" aria-hidden="true"></i> Tra cứu mối quan hệ</h2>
                    </div>
                </div>
                <div class="relationship-finder-controls">
                    <label class="relationship-member-field">Thành viên thứ nhất
                        <input id="relationship-first-member" type="text" placeholder="Gõ tên để tìm thành viên..." autocomplete="off" aria-autocomplete="list" aria-expanded="false">
                        <div class="relationship-member-suggestions" id="relationship-first-suggestions" role="listbox" hidden></div>
                    </label>
                    <button id="relationship-swap-members" class="btn-control" type="button" aria-label="Đổi vị trí hai thành viên" title="Đổi vị trí hai thành viên">
                        <i class="fas fa-exchange-alt" aria-hidden="true"></i>
                    </button>
                    <label class="relationship-member-field">Thành viên thứ hai
                        <input id="relationship-second-member" type="text" placeholder="Gõ tên để tìm thành viên..." autocomplete="off" aria-autocomplete="list" aria-expanded="false">
                        <div class="relationship-member-suggestions" id="relationship-second-suggestions" role="listbox" hidden></div>
                    </label>
                    <button id="relationship-search-button" class="btn-save" type="button">Tra cứu</button>
                </div>
                <div id="relationship-result" class="relationship-result" aria-live="polite"></div>
            </section>
            <div class="lineage-container" style="display:flex; gap:20px; height: calc(100vh - 230px); flex-direction: column;">
                <div class="lineage-sidebar" style="width:100%; flex-shrink:0; border-bottom:1px solid #eee; padding-bottom: 10px;">
                    <div id="lineageGenerations" style="display:flex; gap:10px; overflow-x:auto; padding: 5px 0; align-items: center;"></div>
                </div>
                <div class="lineage-content" style="flex:1; overflow-y:auto; padding: 0 10px;">
                    <h2 id="lineageTitle" style="margin-top:0; color:#d32f2f; border-bottom:2px solid #eee; padding-bottom:10px; position:sticky; top:0; background:#fff; z-index:1;"></h2>
                    <div id="lineageList"></div>
                </div>
            </div>
        `;
        initLineage();
        initializeRelationshipFinder();
    }
    updateRelationshipMemberOptions();
}

function getSpousesForMember(member, members = allMembers) {
    if (!member) return [];

    const spouseList = [];
    if (member.pid) {
        const spouse = members.find(item => String(item.id) === String(member.pid));
        if (spouse) spouseList.push(spouse);
    }
    members.forEach(item => {
        if (String(item.pid) === String(member.id)
            && !spouseList.some(spouse => String(spouse.id) === String(item.id))) {
            spouseList.push(item);
        }
    });

    return spouseList.sort((a, b) =>
        (parseInt(a.order) || 99) - (parseInt(b.order) || 99)
    );
}

function renderMemberPersonIcon(member, iconClass) {
    const genderClass = member.gender === 'Nam' ? 'male' : member.gender === 'Nữ' ? 'female' : '';
    return `<i class="fas fa-user ${iconClass} ${genderClass}" aria-hidden="true"></i>`;
}

function updateRelationshipMemberOptions() {
    const inputs = [
        document.getElementById('relationship-first-member'),
        document.getElementById('relationship-second-member')
    ].filter(Boolean);
    if (!inputs.length) return;
    const selectedIds = inputs.map(input => input.dataset.memberId || '');
    const sortedMembers = [...allMembers].sort((a, b) =>
        String(a.full_name || '').localeCompare(String(b.full_name || ''), 'vi')
        || String(a.id).localeCompare(String(b.id), undefined, { numeric: true })
    );
    const labels = sortedMembers.map(member => {
        const generation = member.generation ? ` · Đời thứ ${member.generation}` : '';
        const branch = member.branch ? ` · ${getBranchDisplayName(member.branch)}` : '';
        const spouses = getSpousesForMember(member);
        const spouseLabel = spouses.length
            ? ` · ${member.gender === 'Nam' ? 'Vợ' : member.gender === 'Nữ' ? 'Chồng' : 'Vợ/chồng'}: ${spouses.map(spouse => spouse.full_name || 'Chưa có tên').join(', ')}`
            : '';
        return `${member.full_name || 'Chưa có tên'}${generation}${branch}${spouseLabel}`;
    });
    const counts = new Map();
    labels.forEach(label => counts.set(label, (counts.get(label) || 0) + 1));
    window.relationshipMemberOptions = sortedMembers.map((member, index) => ({
        id: String(member.id),
        name: String(member.full_name || 'Chưa có tên'),
        label: counts.get(labels[index]) > 1 ? `${labels[index]} · mã ${member.id}` : labels[index],
        generation: member.generation ? `Đời thứ ${member.generation}` : '',
        branch: member.branch ? getBranchDisplayName(member.branch) : ''
    }));
    inputs.forEach((input, index) => {
        const selected = window.relationshipMemberOptions.find(item => item.id === selectedIds[index]);
        input.value = selected?.label || '';
        input.dataset.memberId = selected?.id || '';
    });
}

function hideRelationshipSuggestions(input) {
    const list = document.getElementById(input.id.replace('-member', '-suggestions'));
    if (list) list.hidden = true;
    input.setAttribute('aria-expanded', 'false');
}

function renderRelationshipSuggestions(input) {
    const list = document.getElementById(input.id.replace('-member', '-suggestions'));
    if (!list) return;
    const query = normalizeVietnameseSearchText(input.value);
    const options = window.relationshipMemberOptions || [];
    const matches = options.filter(item =>
        !query || normalizeVietnameseSearchText(item.label).includes(query) ||
        normalizeVietnameseSearchText(item.name).includes(query) || item.id.toLocaleLowerCase().includes(query)
    ).slice(0, 30);
    list.replaceChildren();
    if (!matches.length) {
        const empty = document.createElement('div');
        empty.className = 'relationship-suggestion-empty';
        empty.textContent = 'Không tìm thấy thành viên phù hợp';
        list.appendChild(empty);
    } else {
        matches.forEach(item => {
            const option = document.createElement('button');
            option.type = 'button';
            option.className = 'relationship-suggestion-option';
            option.setAttribute('role', 'option');
            const name = document.createElement('strong');
            name.textContent = item.name;
            const meta = document.createElement('small');
            meta.textContent = [item.generation, item.branch, `Mã: ${item.id}`].filter(Boolean).join(' · ');
            option.append(name, meta);
            option.addEventListener('click', () => {
                input.value = item.label;
                input.dataset.memberId = item.id;
                hideRelationshipSuggestions(input);
                input.focus({ preventScroll: true });
            });
            list.appendChild(option);
        });
    }
    list.hidden = false;
    input.setAttribute('aria-expanded', 'true');
}

function initializeRelationshipFinder() {
    const memberInputs = [
        document.getElementById('relationship-first-member'),
        document.getElementById('relationship-second-member')
    ].filter(Boolean);
    memberInputs.forEach(input => {
        input.addEventListener('focus', () => renderRelationshipSuggestions(input));
        input.addEventListener('input', () => {
            input.dataset.memberId = '';
            renderRelationshipSuggestions(input);
        });
        input.addEventListener('keydown', event => {
            if (event.key === 'Escape') hideRelationshipSuggestions(input);
        });
        input.addEventListener('blur', () => setTimeout(() => hideRelationshipSuggestions(input), 180));
    });
    document.addEventListener('pointerdown', event => {
        if (event.target.closest('.relationship-member-field')) return;
        memberInputs.forEach(hideRelationshipSuggestions);
    });
    document.getElementById('relationship-search-button')?.addEventListener('click', analyzeMemberRelationship);
    document.getElementById('relationship-swap-members')?.addEventListener('click', () => {
        const first = document.getElementById('relationship-first-member');
        const second = document.getElementById('relationship-second-member');
        const value = first.value, id = first.dataset.memberId;
        first.value = second.value; first.dataset.memberId = second.dataset.memberId;
        second.value = value; second.dataset.memberId = id;
    });
}
function getRelationshipSummary(relationship, first, second) {
    const firstLabel = relationship.firstToSecond || 'Chưa đủ dữ liệu để kết luận danh xưng';
    const secondLabel = relationship.secondToFirst || 'Chưa đủ dữ liệu để kết luận danh xưng';
    if (relationship.firstGenerations === 0) {
        return `${first.full_name} là ${firstLabel} của ${second.full_name}. Quan hệ ngược lại: ${second.full_name} là ${secondLabel} của ${first.full_name}.`;
    }
    if (relationship.secondGenerations === 0) {
        return `${second.full_name} là ${secondLabel} của ${first.full_name}. Quan hệ ngược lại: ${first.full_name} là ${firstLabel} của ${second.full_name}.`;
    }
    return `${first.full_name} đối với ${second.full_name}: ${firstLabel}. Quan hệ ngược lại, ${second.full_name} đối với ${first.full_name}: ${secondLabel}.`;
}

function getRelationshipEvidence(relationship, first, second) {
    const linkCount = count => `${count} liên kết cha/mẹ`;
    const sideLabel = side => side === 'paternal' ? 'bên nội' : side === 'maternal' ? 'bên ngoại' : 'nhánh chưa xác định';
    const sides = relationship.firstGenerations === 0
        ? sideLabel(relationship.sideB)
        : relationship.secondGenerations === 0
            ? sideLabel(relationship.sideA)
            : relationship.sideA === relationship.sideB
                ? sideLabel(relationship.sideA)
                : sideLabel(relationship.sideA) + ' và ' + sideLabel(relationship.sideB);
    return 'Căn cứ: đường huyết thống qua cả cha và mẹ, tổ tiên chung ' + relationship.commonAncestor.full_name
        + '; ' + first.full_name + ' cách ' + linkCount(relationship.firstGenerations)
        + ', ' + second.full_name + ' cách ' + linkCount(relationship.secondGenerations)
        + '; hai đường đi thuộc ' + sides + '. Khoảng cách tính theo liên kết cha/mẹ thực tế, không dựa vào trường đời.';
}

function renderRelationshipPath(path, selectedMember) {
    const intermediateMembers = path.slice(1);
    if (!intermediateMembers.length) {
        return `<p class="relationship-path-self">${escapeManagedUserText(selectedMember.full_name)} là tổ tiên chung.</p>`;
    }
    return `<ol class="relationship-path">${intermediateMembers.map((member, index) => `
        <li>
            ${index > 0 ? '<i class="fas fa-arrow-down" aria-hidden="true"></i>' : ''}
            <span class="relationship-node ${index === intermediateMembers.length - 1 ? 'selected' : ''}">
                <strong>${escapeManagedUserText(member.full_name || 'Chưa có tên')}</strong>
                <small>${member.generation ? `Đời thứ ${escapeManagedUserText(member.generation)} · ` : ''}Mã ${escapeManagedUserText(member.id)}${getSpouseRelationshipText(member)}</small>
            </span>
        </li>
    `).join('')}</ol>`;
}

function getSpouseRelationshipText(member) {
    const spouses = getSpousesForMember(member);
    if (!spouses.length) return '';
    const label = member.gender === 'Nam' ? 'Vợ' : member.gender === 'Nữ' ? 'Chồng' : 'Vợ/chồng';
    return ` · ${label}: ${spouses.map(spouse => escapeManagedUserText(spouse.full_name || 'Chưa có tên')).join(', ')}`;
}

function renderRelationshipResults(result) {
    const container = document.getElementById('relationship-result');
    if (!container) return;
    if (result.status === 'same-member') {
        container.innerHTML = '<p class="relationship-state">Hãy chọn hai thành viên khác nhau.</p>';
        return;
    }
    if (result.status === 'no-recorded-path') {
        container.innerHTML = '<p class="relationship-state">Chưa tìm thấy chuỗi liên kết cha/mẹ giữa hai thành viên. Điều này không khẳng định họ không có quan hệ; hồ sơ gia phả có thể chưa đủ thông tin.</p>';
        return;
    }

    const first = result.first;
    const second = result.second;
    container.innerHTML = result.relationships.map((relationship, index) => `
        <article class="relationship-connection">
            <p class="relationship-summary">${escapeManagedUserText(getRelationshipSummary(relationship, first, second))}</p>
            <p class="relationship-evidence">${escapeManagedUserText(getRelationshipEvidence(relationship, first, second))}</p>
            <div class="relationship-common-ancestor">
                <span>Tổ tiên chung${index === 0 ? ' gần nhất' : ''}</span>
                <strong>${escapeManagedUserText(relationship.commonAncestor.full_name || 'Chưa có tên')}</strong>
                <small>${relationship.commonAncestorTitle ? `${escapeManagedUserText(relationship.commonAncestorTitle)} · ` : ''}${relationship.commonAncestor.generation ? `Đời thứ ${escapeManagedUserText(relationship.commonAncestor.generation)} · ` : ''}Mã ${escapeManagedUserText(relationship.commonAncestor.id)}</small>
            </div>
            <div class="relationship-branches">
                <section>
                    <h3>Nhánh đến ${escapeManagedUserText(first.full_name)}</h3>
                    ${renderRelationshipPath(relationship.firstPath, first)}
                </section>
                <section>
                    <h3>Nhánh đến ${escapeManagedUserText(second.full_name)}</h3>
                    ${renderRelationshipPath(relationship.secondPath, second)}
                </section>
            </div>
        </article>
    `).join('');
}

async function analyzeMemberRelationship() {
    const firstId = document.getElementById('relationship-first-member')?.dataset.memberId || '';
    const secondId = document.getElementById('relationship-second-member')?.dataset.memberId || '';
    const result = document.getElementById('relationship-result');
    const button = document.getElementById('relationship-search-button');
    if (!firstId || !secondId) {
        if (result) result.innerHTML = '<p class="relationship-state">Hãy chọn đủ hai thành viên từ danh sách gợi ý để tra cứu.</p>';
        return;
    }

    button.disabled = true;
    if (result) result.innerHTML = '<p class="relationship-state">Đang tìm đường liên kết...</p>';
    try {
        const query = new URLSearchParams({ firstId, secondId });
        const response = await fetch(`${API_URL}/api/members/relationship?${query}`, {
            headers: getManagedUserAuthHeaders()
        });
        const data = await response.json();
        if (!response.ok || !data.success) {
            throw new Error(data.message || 'Không thể tra cứu quan hệ.');
        }
        renderRelationshipResults(data);
    } catch (error) {
        console.error('Lỗi tra cứu quan hệ giữa hai thành viên:', error);
        if (result) result.innerHTML = `<p class="relationship-state error" role="alert">${escapeManagedUserText(error.message)}</p>`;
    } finally {
        button.disabled = false;
    }
}

function bindGenealogyCardDoubleClick(container){
    if(!container||container.dataset.memberDblclickBound==='1')return;
    container.dataset.memberDblclickBound='1';
    container.addEventListener('dblclick',event=>{
        const target=event.target instanceof Element?event.target:null;
        const card=target?.closest('.member-card-red, .member-card-blue');
        if(!card||!container.contains(card))return;
        const memberId=card.dataset.memberId||card.id.replace(/^(lineage|branch)-card-/,'');
        if(!memberId)return;
        event.preventDefault();event.stopPropagation();
        const key=String(memberId);
        const pending=typeof memberNameClickTimers!=='undefined'?memberNameClickTimers.get(key):null;
        if(pending){clearTimeout(pending);memberNameClickTimers.delete(key);}
        const member=allMembers.find(item=>String(item.id)===key);
        if(!member)return;
        const branchCode=getInputBranch();
        const canEdit=isAdmin()|| (!!branchCode&&String(member.branch)===String(branchCode));
        if(canEdit)window.openEditModal(member.id,event);else openViewMemberModal(member.id);
    },true);
}
function initLineage() {
    if (!allMembers || allMembers.length === 0) return;
    renderLineageSidebar();
    // Mặc định chọn đời 1 nếu chưa có nội dung
    const list = document.getElementById('lineageList');
    if (list && list.innerHTML === '') {
        renderLineageMembers(1);
    }
}

function renderLineageSidebar() {
    const container = document.getElementById('lineageGenerations');
    if (!container) return;
    container.innerHTML = '';

    const stats = {};
    let maxGen = 0;

    allMembers.forEach(m => {
        const gen = parseInt(m.generation) || 1;
        if (gen > maxGen) maxGen = gen;
        if (!stats[gen]) stats[gen] = { total: 0 };
        stats[gen].total++;
    });

    for (let i = 1; i <= maxGen; i++) {
        const s = stats[i] || { total: 0 };
        const btn = document.createElement('div');
        btn.className = 'gen-btn';
        btn.style.minWidth = 'fit-content';
        btn.style.marginBottom = '0';
        if (i === 1) btn.classList.add('active');
        btn.onclick = () => renderLineageMembers(i);
        btn.dataset.gen = i;
        btn.id = `gen-btn-${i}`; // Thêm ID để dễ tìm
        
        btn.innerHTML = `<span>Đời thứ ${i}</span><span class="gen-badge">${s.total}</span>`;
        container.appendChild(btn);
    }
}

function prioritizeMemberInList(members, memberId) {
    if (!memberId) return members;

    const normalizedId = String(memberId);
    const list = [...members];

    list.sort((a, b) => {
        const areSpouses = String(a.id) === String(b.pid) || String(b.id) === String(a.pid);
        if (areSpouses && a.gender !== b.gender) return a.gender === 'Nam' ? -1 : 1;

        const aMatch = String(a.id) === normalizedId;
        const bMatch = String(b.id) === normalizedId;
        if (aMatch !== bMatch) return aMatch ? -1 : 1;

        if (a.gender !== b.gender) return a.gender === 'Nam' ? -1 : 1;
        return (parseInt(a.order) || 99) - (parseInt(b.order) || 99);
    });

    return list;
}

function renderLineageMembers(generation) {
    bindGenealogyCardDoubleClick(document.getElementById('lineageList'));
    document.querySelectorAll('#lineageGenerations .gen-btn').forEach(b => {
        b.classList.toggle('active', parseInt(b.dataset.gen) === generation);
    });

    const container = document.getElementById('lineageList');
    if (!container) return;
    container.innerHTML = '';

    const members = prioritizeMemberInList(
        allMembers.filter(m => parseInt(m.generation) === generation),
        window.currentFocusMemberId
    );
    const title = document.getElementById('lineageTitle');
    if (title) title.textContent = `Đời thứ ${generation}: ${members.length} người`;
    
    if (members.length === 0) {
        container.innerHTML = '<div style="text-align:center; color:#666; padding:20px;">Không có thành viên nào.</div>';
        return;
    }

    members.forEach(m => {
        // Tìm toàn bộ vợ/chồng theo cả hai chiều quan hệ
        const spouses = getSpousesForMember(m);
        const spouseLabel = m.gender === 'Nam' ? 'Vợ' : m.gender === 'Nữ' ? 'Chồng' : 'Vợ/Chồng';
        
        // Tìm con cái
        const children = allMembers.filter(c => String(c.fid) === String(m.id) || String(c.mid) === String(m.id))
                                   .sort((a, b) => (parseInt(a.order) || 99) - (parseInt(b.order) || 99));

        // Tìm tên bố mẹ
        let fatherName = "";
        let motherName = "";
        let fatherId = "";
        let motherId = "";

        if (m.fid) {
            const f = allMembers.find(p => String(p.id) === String(m.fid));
            if (f) { fatherName = f.full_name; fatherId = f.id; }
        }
        if (m.mid) {
            const mo = allMembers.find(p => String(p.id) === String(m.mid));
            if (mo) { motherName = mo.full_name; motherId = mo.id; }
        }

        let parentHtml = "";
        if (generation === 1) {
            parentHtml = '<span style="font-weight:bold; color:#d97706;">👑 Thủy Tổ</span>';
        } else {
            if (fatherName) {
                parentHtml += `<div style="display:flex; align-items:center; gap:5px;"><i class="fas fa-male" style="color:#3b82f6; width:12px;"></i> Cha: <strong><a href="javascript:void(0)" onclick="jumpToLineageMember('${fatherId}')" class="jump-link">${fatherName}</a></strong></div>`;
            }
            if (motherName) {
                parentHtml += `<div style="display:flex; align-items:center; gap:5px;"><i class="fas fa-female" style="color:#ec4899; width:12px;"></i> Mẹ: <strong><a href="javascript:void(0)" onclick="jumpToLineageMember('${motherId}')" class="jump-link">${motherName}</a></strong></div>`;
            }
            if (!fatherName && !motherName) parentHtml = '<span style="color:#999; font-style:italic;">Chưa cập nhật cha mẹ</span>';
        }

        const avatar = m.image || (m.gender === 'Nam' ? 'https://cdn-icons-png.flaticon.com/512/4128/4128176.png' : 'https://cdn-icons-png.flaticon.com/512/4128/4128349.png');
        const spouseSummary = spouses.length
            ? `${spouseLabel}: ${spouses.map(spouse => `<span class="spouse-name-with-icon">${renderMemberPersonIcon(spouse, 'member-spouse-icon')}<a href="javascript:void(0)" data-member-id="${escapeManagedUserText(spouse.id)}" data-jump-target="lineage" title="Nhấn để đến thẻ thành viên" class="jump-link child-member-edit-target">${escapeManagedUserText(spouse.full_name || 'Chưa có tên')}</a></span>`).join(', ')}`
            : '';

        const card = document.createElement('div');
        card.className = 'member-card-red';
        card.id = `lineage-card-${m.id}`; // Gắn ID để scroll tới
        card.dataset.memberId = String(m.id);
        card.innerHTML = `
            <div class="card-header-red">
                <div class="parent-info" style="display:flex; flex-direction:column; gap:2px; text-transform:none; font-weight:normal;">${parentHtml}</div>
                <div class="main-info">
                    <img src="${avatar}" class="avatar-circle-small" title="Nhấp đúp để sửa thông tin thành viên" onerror="this.src='https://via.placeholder.com/50'">
                    <div style="flex:1">
                        <h3 class="member-name-red" title="Nhấp đúp để sửa thông tin thành viên">${renderMemberPersonIcon(m, 'member-name-icon')}<span>${escapeManagedUserText(m.full_name || 'Chưa có tên')}</span></h3>
                        <p class="meta-info">
                            ${spouseSummary ? `<span class="lineage-spouse-summary">${spouseSummary}</span>` : '<span class="lineage-spouse-summary empty">Chưa ghi nhận vợ/chồng</span>'}
                            <button class="expand-toggle" type="button" aria-expanded="true" aria-label="Ẩn danh sách con cái" title="Ẩn danh sách con cái" onclick="toggleLineageDetails(this)">
                                <span>Thu gọn</span>
                                <i class="fas fa-chevron-down" style="transform:rotate(180deg)"></i>
                            </button>
                        </p>
                    </div>
                </div>
            </div>
            <div class="card-details open" aria-label="Danh sách con cái">
                ${children.map((c, idx) => `<div class="sub-row"><span class="label-gold">Con thứ ${childOrderNumber(c, idx)}</span> <span class="sub-name"><a href="javascript:void(0)" data-member-id="${escapeManagedUserText(c.id)}" data-jump-target="lineage" title="Nhấp đúp để sửa thông tin thành viên" class="jump-link child-member-edit-target">${c.full_name}</a></span></div>`).join('')}
                ${children.length === 0 ? '<div style="color:#999; font-size:13px; font-style:italic;">Chưa có thông tin con cái.</div>' : ''}
            </div>
        `;
        container.appendChild(card);
    });
}

function toggleLineageDetails(btn) {
    const card = btn.closest('.member-card-red') || btn.closest('.member-card-blue');
    const details = card.querySelector('.card-details');
    const icon = btn.querySelector('i');
    const isOpen = details.classList.toggle('open');
    if (icon) icon.style.transform = isOpen ? 'rotate(180deg)' : 'rotate(0deg)';
    btn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
    btn.setAttribute('aria-label', isOpen ? 'Ẩn danh sách con cái' : 'Hiển thị danh sách con cái');
    btn.title = isOpen ? 'Ẩn danh sách con cái' : 'Hiển thị danh sách con cái';
    const label = btn.querySelector('span');
    if (label) label.textContent = isOpen ? 'Thu gọn' : 'Danh sách';
}
// Expose global
window.toggleLineageDetails = toggleLineageDetails;

function childOrderNumber(child, index) {
    const recordedOrder = Number.parseInt(child?.order, 10);
    return Number.isInteger(recordedOrder) && recordedOrder > 0
        ? recordedOrder
        : index + 1;
}

/* ==========================================================
   9. LOGIC TAB PHÂN PHÁI (BRANCHES)
========================================================== */

function renderBranchesTab() {
    const container = document.getElementById('branches-tab');
    if (!container) return;

    if (!container.querySelector('.branch-container')) {
        container.innerHTML = `
            <div class="branch-container" style="display:flex; gap:20px; height: calc(100vh - 230px); flex-direction: column;">
                <div class="branch-sidebar" style="width:100%; flex-shrink:0; border-bottom:1px solid #eee; padding-bottom: 10px;">
                    <div id="branchListSidebar" style="display:flex; gap:10px; overflow-x:auto; padding: 5px 0; align-items: center;"></div>
                </div>
                <div class="branch-content" style="flex:1; overflow-y:auto; padding: 0 10px;">
                    <h2 id="branchTitle" style="margin-top:0; color:#1d4ed8; border-bottom:2px solid #eee; padding-bottom:10px; position:sticky; top:0; background:#fff; z-index:1;"></h2>
                    <div id="branchMemberList"></div>
                </div>
            </div>
        `;
        initBranches();
    }
}

function initBranches() {
    if (!allMembers || allMembers.length === 0) return;
    renderBranchSidebar();
}

function renderBranchSidebar() {
    const container = document.getElementById('branchListSidebar');
    if (!container) return;
    container.innerHTML = '';

    const stats = {};
    allMembers.forEach(m => {
        const branchName = m.branch ? m.branch.trim() : "Chưa phân phái";
        if (!stats[branchName]) stats[branchName] = { total: 0, name: branchName };
        stats[branchName].total++;
    });

    const sortedBranches = Object.values(stats).sort((a, b) => {
        if (a.name === "Chưa phân phái") return 1;
        if (b.name === "Chưa phân phái") return -1;
        return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
    });

    // Trên điện thoại ẩn mục Tổ khảo; mặc định chọn chi phái đầu tiên còn hiển thị.
    const isMobile = window.matchMedia('(max-width: 768px)').matches;
    const firstVisibleBranch = sortedBranches.find(br => !(isMobile && br.name === '0'))
        || sortedBranches[0];

    sortedBranches.forEach(br => {
        const btn = document.createElement('div');
        btn.className = 'gen-btn';
        if (br.name === '0') btn.classList.add('branch-ancestor');
        btn.style.minWidth = 'fit-content';
        btn.style.marginBottom = '0';
        if (firstVisibleBranch && br.name === firstVisibleBranch.name) {
            btn.classList.add('active');
            renderBranchMembers(br.name);
        }
        
        btn.onclick = () => {
            document.querySelectorAll('#branchListSidebar .gen-btn').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            renderBranchMembers(br.name);
        };
        
        btn.dataset.branchName = br.name; // Gắn data để tìm kiếm
        // Map tên phái hiển thị đẹp hơn
        const branchMap = { '0': 'Tổ khảo', '1': 'Phái Nhất', '2': 'Phái Nhì', '3': 'Phái Ba', '4': 'Phái Bốn' };
        const displayName = branchMap[br.name] || (br.name === 'Gốc' ? 'Gốc' : br.name);

        btn.innerHTML = `<span>${displayName}</span><span class="gen-badge">${br.total} người</span>`;
        container.appendChild(btn);
    });
}

function renderBranchMembers(branchName) {
    bindGenealogyCardDoubleClick(document.getElementById('branchMemberList'));
    const title = document.getElementById('branchTitle');
    const branchMap = { '0': 'Tổ khảo', '1': 'Phái Nhất', '2': 'Phái Nhì', '3': 'Phái Ba', '4': 'Phái Bốn' };
    const displayName = branchMap[branchName] || (branchName === 'Gốc' ? 'Gốc' : branchName);
    
    if (title) title.textContent = `Danh sách thành viên thuộc: ${displayName}`;

    const container = document.getElementById('branchMemberList');
    if (!container) return;
    container.innerHTML = '';

    let members = allMembers.filter(m => {
        const mBranch = m.branch ? m.branch.trim() : "Chưa phân phái";
        return mBranch === branchName;
    });

    members = prioritizeMemberInList(members, window.currentFocusMemberId);

    // Sắp xếp: Đời -> Chồng trước, vợ sau -> Order
    members.sort((a, b) => {
        const genA = parseInt(a.generation) || 0;
        const genB = parseInt(b.generation) || 0;
        if (genA !== genB) return genA - genB;

        const isSpousePair = String(a.id) === String(b.pid) || String(b.id) === String(a.pid);
        if (isSpousePair && a.gender !== b.gender) {
            return a.gender === 'Nam' ? -1 : 1;
        }

        const aMatch = String(a.id) === String(window.currentFocusMemberId);
        const bMatch = String(b.id) === String(window.currentFocusMemberId);
        if (aMatch !== bMatch) return aMatch ? -1 : 1;

        if (a.gender !== b.gender) {
            return a.gender === 'Nam' ? -1 : 1;
        }

        return (parseInt(a.order) || 99) - (parseInt(b.order) || 99);
    });

    if (members.length === 0) {
        container.innerHTML = '<div style="text-align:center; color:#666; padding:20px;">Không có thành viên nào.</div>';
        return;
    }

    members.forEach(m => {
        try {
            // Tìm toàn bộ vợ/chồng theo cả hai chiều quan hệ
            const spouses = getSpousesForMember(m);
            const spouseLabel = m.gender === 'Nam' ? 'Vợ' : m.gender === 'Nữ' ? 'Chồng' : 'Vợ/Chồng';
            
            // Tìm con cái
            const children = allMembers.filter(c => String(c.fid) === String(m.id) || String(c.mid) === String(m.id))
                                    .sort((a, b) => (parseInt(a.order) || 99) - (parseInt(b.order) || 99));

            // Tìm tên bố mẹ
            let fatherName = "";
            let motherName = "";
            if (m.fid) {
                const f = allMembers.find(p => String(p.id) === String(m.fid));
                if (f) fatherName = `<a href="javascript:void(0)" onclick="jumpToBranchMember('${f.id}')" class="jump-link">${f.full_name}</a>`;
            }
            if (m.mid) {
                const mo = allMembers.find(p => String(p.id) === String(m.mid));
                if (mo) motherName = `<a href="javascript:void(0)" onclick="jumpToBranchMember('${mo.id}')" class="jump-link">${mo.full_name}</a>`;
            }

            let parentText = "";
            if ((parseInt(m.generation) || 1) === 1) parentText = "Thủy Tổ";
            else {
                const parts = [];
                if (fatherName) parts.push(`Cha: ${fatherName}`);
                if (motherName) parts.push(`Mẹ: ${motherName}`);
                parentText = parts.length > 0 ? parts.join(" | ") : "";
            }

            const avatar = m.image || (m.gender === 'Nam' ? 'https://cdn-icons-png.flaticon.com/512/4128/4128176.png' : 'https://cdn-icons-png.flaticon.com/512/4128/4128349.png');
            const spouseSummary = spouses.length
                ? `${spouseLabel}: ${spouses.map(spouse => `<span class="spouse-name-with-icon">${renderMemberPersonIcon(spouse, 'member-spouse-icon')}<a href="javascript:void(0)" data-member-id="${escapeManagedUserText(spouse.id)}" data-jump-target="branch" title="Nhấn để đến thẻ thành viên" class="jump-link child-member-edit-target">${escapeManagedUserText(spouse.full_name || 'Chưa có tên')}</a></span>`).join(', ')}`
                : '';

            const card = document.createElement('div');
            card.className = 'member-card-blue';
            card.id = `branch-card-${m.id}`; // Gắn ID để scroll tới
            card.dataset.memberId = String(m.id);
            card.innerHTML = `
                <div class="card-header-blue">
                    <div class="parent-info">${parentText ? parentText + ' | ' : ''}Đời ${m.generation}</div>
                    <div class="main-info">
                        <img src="${avatar}" class="avatar-circle-small" title="Nhấp đúp để sửa thông tin thành viên" onerror="this.src='https://via.placeholder.com/50'">
                        <div style="flex:1">
                            <h3 class="member-name-blue" title="Nhấp đúp để sửa thông tin thành viên">${renderMemberPersonIcon(m, 'member-name-icon')}<span>${escapeManagedUserText(m.full_name || 'Chưa có tên')}</span></h3>
                            <p class="meta-info">
                                ${spouseSummary ? `<span class="branch-spouse-summary">${spouseSummary}</span>` : '<span class="branch-spouse-summary empty">Chưa ghi nhận vợ/chồng</span>'}
                                <button class="expand-toggle" type="button" aria-expanded="true" aria-label="Ẩn danh sách con cái" title="Ẩn danh sách con cái" onclick="toggleLineageDetails(this)">
                                    <span>Thu gọn</span>
                                    <i class="fas fa-chevron-down" style="transform:rotate(180deg)"></i>
                                </button>
                            </p>
                        </div>
                    </div>
                </div>
                <div class="card-details open" aria-label="Danh sách con cái">
                    ${children.length
                        ? children.map((child, cIdx) => `
                            <div class="sub-row branch-child-row">
                                <span class="label-gold child-order-label">Con thứ ${childOrderNumber(child, cIdx)}</span>
                                <span class="sub-name"><a href="javascript:void(0)" data-member-id="${escapeManagedUserText(child.id)}" data-jump-target="branch" title="Nhấp đúp để sửa thông tin thành viên" class="jump-link child-member-edit-target">${escapeManagedUserText(child.full_name || 'Chưa có tên')}</a></span>
                            </div>
                        `).join('')
                        : '<div style="color:#999; font-size:13px; font-style:italic;">Chưa có thông tin con cái.</div>'}
                </div>
            `;
            container.appendChild(card);
        } catch (err) {
            console.error("Lỗi hiển thị thành viên phân phái:", m.full_name, err);
        }
    });
}

// --- CÁC HÀM HỖ TRỢ ĐIỀU HƯỚNG VÀ HIGHLIGHT ---

const memberHighlightTimeouts = new WeakMap();

function scrollToAndHighlight(elementId) {
    const el = document.getElementById(elementId);
    if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        const existingTimeout = memberHighlightTimeouts.get(el);
        if (existingTimeout) clearTimeout(existingTimeout);
        el.classList.remove('highlight-card');
        void el.offsetWidth;
        el.classList.add('highlight-card');
        memberHighlightTimeouts.set(el, setTimeout(() => {
            el.classList.remove('highlight-card');
            memberHighlightTimeouts.delete(el);
        }, 2000));
        return true;
    } else {
        console.warn('Không tìm thấy thẻ thành viên:', elementId);
        return false;
    }
}

window.jumpToLineageMember = function(memberId) {
    const member = allMembers.find(m => String(m.id) === String(memberId));
    if (!member) return;

    window.currentFocusMemberId = memberId;
    
    const gen = parseInt(member.generation) || 1;
    
    // Chuyển sang đời của thành viên đó
    renderLineageMembers(gen);
    
    // Cuộn sidebar đến nút đời tương ứng (trên mobile)
    const btn = document.getElementById(`gen-btn-${gen}`);
    if (btn) btn.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
    
    // Đợi render xong rồi cuộn tới thẻ
    setTimeout(() => {
        scrollToAndHighlight(`lineage-card-${memberId}`);
    }, 150);
};

window.jumpToBranchMember = function(memberId) {
    const member = allMembers.find(m => String(m.id) === String(memberId));
    if (!member) return;

    window.currentFocusMemberId = memberId;
    
    const branchName = member.branch ? member.branch.trim() : "Chưa phân phái";
    
    // Cập nhật trạng thái active trên sidebar
    const sidebar = document.getElementById('branchListSidebar');
    if (sidebar) {
        const btns = sidebar.querySelectorAll('.gen-btn');
        btns.forEach(btn => {
            if (btn.dataset.branchName === branchName) {
                btn.classList.add('active');
                // Cuộn sidebar đến nút phái tương ứng (trên mobile)
                btn.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
            } else {
                btn.classList.remove('active');
            }
        });
    }
    
    renderBranchMembers(branchName);
    
    setTimeout(() => {
        scrollToAndHighlight(`branch-card-${memberId}`);
    }, 150);
};

// ============================================================
// GIAI ĐOẠN 2.3: TÌM KIẾM TOÀN CỤC (Ctrl+K)
// Tìm trực tiếp trên dữ liệu thành viên đã được tải vào allMembers.
// Không tạo API mới và không thay đổi dữ liệu hồ sơ.
// ============================================================
(function initGlobalMemberSearch() {
    let activeIndex = -1;
    let currentResults = [];
    let searchOverlay = null;

    function normalizeGlobalSearch(value) {
        return normalizeVietnameseSearchText(value);
    }

    function escapeGlobalSearch(value) {
        if (typeof escapeManagedUserText === 'function') return escapeManagedUserText(value);
        return String(value == null ? '' : value).replace(/[&<>"']/g, ch => ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
        })[ch]);
    }

    function getSearchFields(member) {
        return [
            member.full_name, member.id, member.generation, member.branch,
            member.gender, member.birth_date, member.death_date,
            member.fid, member.mid, member.job, member.address
        ].map(normalizeGlobalSearch).filter(Boolean);
    }

    function ensureOverlay() {
        if (searchOverlay) return searchOverlay;
        searchOverlay = document.createElement('div');
        searchOverlay.id = 'global-member-search';
        searchOverlay.className = 'global-member-search';
        searchOverlay.hidden = true;
        searchOverlay.innerHTML = `
            <div class="global-member-search-backdrop" data-global-search-close></div>
            <section class="global-member-search-dialog" role="dialog" aria-modal="true" aria-labelledby="global-member-search-title">
                <div class="global-member-search-top">
                    <i class="fas fa-search" aria-hidden="true"></i>
                    <label id="global-member-search-title" class="sr-only" for="global-member-search-input">Tìm kiếm toàn cục</label>
                    <input id="global-member-search-input" type="search" autocomplete="off" spellcheck="false"
                        placeholder="Tìm tên, mã, đời, phái, năm sinh..." aria-controls="global-member-search-results"
                        aria-autocomplete="list">
                    <kbd>ESC</kbd>
                </div>
                <div id="global-member-search-results" class="global-member-search-results" role="listbox" aria-label="Kết quả tìm kiếm">
                    <p class="global-member-search-hint">Nhập từ khóa để tìm thành viên trong toàn bộ gia phả.</p>
                </div>
                <footer class="global-member-search-footer">
                    <span><kbd>↑</kbd><kbd>↓</kbd> Di chuyển</span>
                    <span><kbd>Enter</kbd> Mở hồ sơ</span>
                    <span><kbd>Ctrl</kbd> + <kbd>K</kbd> Mở tìm kiếm</span>
                </footer>
            </section>`;
        // Đưa overlay ra khỏi body để tránh bị giới hạn bởi ancestor có transform/filter.
        document.documentElement.appendChild(searchOverlay);

        const input = searchOverlay.querySelector('#global-member-search-input');
        const results = searchOverlay.querySelector('#global-member-search-results');
        input.addEventListener('input', renderResults);
        results.addEventListener('click', event => {
            const option = event.target.closest('[data-global-member-id]');
            if (option) selectResult(option.dataset.globalMemberId);
        });
        searchOverlay.addEventListener('click', event => {
            if (event.target.closest('[data-global-search-close]')) closeSearch();
        });
        return searchOverlay;
    }

    function openSearch() {
        const overlay = ensureOverlay();
        overlay.hidden = false;
        document.body.classList.add('global-member-search-open');
        const input = overlay.querySelector('#global-member-search-input');
        input.value = '';
        activeIndex = -1;
        currentResults = [];
        renderResults();
        requestAnimationFrame(() => input.focus());
    }

    function closeSearch() {
        if (!searchOverlay || searchOverlay.hidden) return;
        searchOverlay.hidden = true;
        document.body.classList.remove('global-member-search-open');
        activeIndex = -1;
    }

    function renderResults() {
        if (!searchOverlay) return;
        const input = searchOverlay.querySelector('#global-member-search-input');
        const container = searchOverlay.querySelector('#global-member-search-results');
        const query = normalizeGlobalSearch(input.value);
        if (!query) {
            currentResults = [];
            activeIndex = -1;
            container.innerHTML = '<p class="global-member-search-hint">Nhập tên, mã thành viên hoặc thông tin như đời, phái, năm sinh để tra cứu.</p>';
            input.removeAttribute('aria-activedescendant');
            return;
        }

        const terms = query.split(' ').filter(Boolean);
        const source = Array.isArray(allMembers) ? allMembers : [];
        currentResults = source.map(member => {
            if (!member || typeof member !== 'object') return null;
            const fields = getSearchFields(member);
            const combined = fields.join(' ');
            if (!terms.every(term => combined.includes(term))) return null;
            let score = 0;
            const id = normalizeGlobalSearch(member.id);
            const name = normalizeGlobalSearch(member.full_name);
            if (id === query) score += 100;
            else if (id.startsWith(query)) score += 45;
            if (name === query) score += 80;
            else if (name.startsWith(query)) score += 35;
            else if (name.includes(query)) score += 15;
            return { member, score };
        }).filter(Boolean)
          .sort((a, b) => b.score - a.score || String(a.member.full_name || '').localeCompare(String(b.member.full_name || ''), 'vi'))
          .slice(0, 12)
          .map(item => item.member);

        activeIndex = currentResults.length ? 0 : -1;
        if (!source.length) {
            container.innerHTML = '<p class="global-member-search-hint">Dữ liệu thành viên chưa tải xong. Vui lòng thử lại sau giây lát.</p>';
            return;
        }
        if (!currentResults.length) {
            container.innerHTML = '<p class="global-member-search-hint">Không tìm thấy thành viên phù hợp.</p>';
            input.removeAttribute('aria-activedescendant');
            return;
        }

        container.innerHTML = currentResults.map((member, index) => {
            const id = escapeGlobalSearch(member.id);
            const name = escapeGlobalSearch(member.full_name || 'Chưa có tên');
            const generation = member.generation ? 'Đời ' + escapeGlobalSearch(member.generation) : '';
            const branch = member.branch ? escapeGlobalSearch(member.branch) : 'Gốc';
            const gender = escapeGlobalSearch(member.gender || '');
            const birth = escapeGlobalSearch(member.birth_date || '');
            const meta = [id ? 'Mã ' + id : '', generation, branch, gender, birth].filter(Boolean).join(' · ');
            return `<button type="button" class="global-member-search-option${index === activeIndex ? ' is-active' : ''}"
                id="global-member-search-option-${index}" role="option" aria-selected="${index === activeIndex}"
                data-global-member-id="${id}">
                <span class="global-member-search-avatar"><i class="fas fa-user" aria-hidden="true"></i></span>
                <span class="global-member-search-person"><strong>${name}</strong><small>${meta}</small></span>
                <i class="fas fa-arrow-turn-up global-member-search-enter" aria-hidden="true"></i>
            </button>`;
        }).join('') + `<p class="global-member-search-count">Hiển thị ${currentResults.length} kết quả phù hợp${source.length > 12 ? ' · tối đa 12 kết quả' : ''}</p>`;
        updateActiveOption();
    }

    function updateActiveOption() {
        if (!searchOverlay) return;
        const input = searchOverlay.querySelector('#global-member-search-input');
        const options = searchOverlay.querySelectorAll('.global-member-search-option');
        options.forEach((option, index) => {
            const active = index === activeIndex;
            option.classList.toggle('is-active', active);
            option.setAttribute('aria-selected', String(active));
        });
        if (activeIndex >= 0 && options[activeIndex]) {
            input.setAttribute('aria-activedescendant', options[activeIndex].id);
            options[activeIndex].scrollIntoView({ block: 'nearest' });
        } else {
            input.removeAttribute('aria-activedescendant');
        }
    }

    function selectResult(memberId) {
        const member = (Array.isArray(allMembers) ? allMembers : []).find(item => String(item.id) === String(memberId));
        if (!member) return;
        closeSearch();
        if (typeof openMemberDetailPage === 'function') {
            openMemberDetailPage(member.id);
        } else if (typeof openViewMemberModal === 'function') {
            openViewMemberModal(member.id);
        }
    }

    document.addEventListener('keydown', event => {
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
            event.preventDefault();
            if (searchOverlay && !searchOverlay.hidden) {
                searchOverlay.querySelector('#global-member-search-input').focus();
            } else {
                openSearch();
            }
            return;
        }
        if (!searchOverlay || searchOverlay.hidden) return;
        if (event.key === 'Escape') {
            event.preventDefault();
            closeSearch();
        } else if (event.key === 'ArrowDown' && currentResults.length) {
            event.preventDefault();
            activeIndex = (activeIndex + 1) % currentResults.length;
            updateActiveOption();
        } else if (event.key === 'ArrowUp' && currentResults.length) {
            event.preventDefault();
            activeIndex = (activeIndex - 1 + currentResults.length) % currentResults.length;
            updateActiveOption();
        } else if (event.key === 'Enter' && activeIndex >= 0 && currentResults[activeIndex]) {
            event.preventDefault();
            selectResult(currentResults[activeIndex].id);
        }
    });

    window.openGlobalMemberSearch = openSearch;
})();
