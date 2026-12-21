// View helpers, layouts and flash messages.
const { settings } = require('./db');
const c = require('./chit');

const ASSET_V = Date.now().toString(36);

const inr = (n) => '₹' + Number(n || 0).toLocaleString('en-IN');
const inr2 = (n) => '₹' + Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const phoneFmt = (p) => (p && p.length === 10 ? `+91 ${p.slice(0, 5)} ${p.slice(5)}` : p || '');
const MON3 = c.MONTHS.map((m) => m.slice(0, 3));
function fmtDate(d) {
  if (!d) return '';
  const [y, m, day] = String(d).slice(0, 10).split('-');
  return `${day} ${MON3[Number(m) - 1]} ${y}`;
}
function fmtDateTime(s) {
  if (!s) return '';
  const t = String(s).slice(11, 16);
  if (!t) return fmtDate(s);
  let [h, mi] = t.split(':').map(Number);
  const ap = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  return `${fmtDate(s)}, ${h}:${String(mi).padStart(2, '0')} ${ap}`;
}

function fillTpl(tpl, vars) {
  return String(tpl || '').replace(/\{(\w+)\}/g, (m, k) => (vars[k] !== undefined ? String(vars[k]) : m));
}
const waLink = (phone10, text) => `https://wa.me/91${phone10}?text=${encodeURIComponent(text || '')}`;
const waBusiness = (text) => {
  const n = String(settings().whatsapp || '').replace(/\D/g, '');
  return n ? `https://wa.me/${n}${text ? `?text=${encodeURIComponent(text)}` : ''}` : '';
};

// Lucide icon paths (24px grid, stroke icons).
const ICONS = {
  truck: '<path d="M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2"/><path d="M15 18H9"/><path d="M19 18h2a1 1 0 0 0 1-1v-3.65a1 1 0 0 0-.22-.624l-3.48-4.35A1 1 0 0 0 17.52 8H14"/><circle cx="17" cy="18" r="2"/><circle cx="7" cy="18" r="2"/>',
  wallet: '<path d="M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1"/><path d="M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4"/>',
  home: '<path d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8"/><path d="M3 10a2 2 0 0 1 .709-1.528l7-5.999a2 2 0 0 1 2.582 0l7 5.999A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  calendar: '<path d="M8 2v4"/><path d="M16 2v4"/><rect width="18" height="18" x="3" y="4" rx="2"/><path d="M3 10h18"/>',
  card: '<rect width="20" height="14" x="2" y="5" rx="2"/><line x1="2" x2="22" y1="10" y2="10"/>',
  user: '<circle cx="12" cy="8" r="5"/><path d="M20 21a8 8 0 0 0-16 0"/>',
  bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  eye: '<path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/>',
  pencil: '<path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/>',
  printer: '<polyline points="6 9 6 2 18 2 18 9"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect width="12" height="8" x="6" y="14"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" x2="12" y1="15" y2="3"/>',
  whatsapp: '<path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/>',
  trash: '<path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/>',
  search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
  plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
  left: '<path d="m15 18-6-6 6-6"/>',
  right: '<path d="m9 18 6-6-6-6"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" x2="9" y1="12" y2="12"/>',
  dashboard: '<rect width="7" height="9" x="3" y="3" rx="1"/><rect width="7" height="5" x="14" y="3" rx="1"/><rect width="7" height="9" x="14" y="12" rx="1"/><rect width="7" height="5" x="3" y="16" rx="1"/>',
  shield: '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/><path d="m9 12 2 2 4-4"/>',
  alert: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
  settings: '<line x1="21" x2="14" y1="4" y2="4"/><line x1="10" x2="3" y1="4" y2="4"/><line x1="21" x2="12" y1="12" y2="12"/><line x1="8" x2="3" y1="12" y2="12"/><line x1="21" x2="16" y1="20" y2="20"/><line x1="12" x2="3" y1="20" y2="20"/><line x1="14" x2="14" y1="2" y2="6"/><line x1="8" x2="8" y1="10" y2="14"/><line x1="16" x2="16" y1="18" y2="22"/>',
  upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" x2="12" y1="3" y2="15"/>',
  copy: '<rect width="14" height="14" x="8" y="8" rx="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
  users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
  file: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M16 13H8"/><path d="M16 17H8"/>',
  clock: '<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>',
  gift: '<rect x="3" y="8" width="18" height="4" rx="1"/><path d="M12 8v13"/><path d="M19 12v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7"/><path d="M7.5 8a2.5 2.5 0 0 1 0-5A4.8 8 0 0 1 12 8a4.8 8 0 0 1 4.5-5 2.5 2.5 0 0 1 0 5"/>',
  menu: '<line x1="4" x2="20" y1="12" y2="12"/><line x1="4" x2="20" y1="6" y2="6"/><line x1="4" x2="20" y1="18" y2="18"/>',
  external: '<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
};
const icon = (name, cls = 'w-[18px] h-[18px]') =>
  `<svg class="${cls}" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ''}</svg>`;

const STATUS_PILL = {
  paid: ['pill-green', 'Paid'],
  approved: ['pill-green', 'Approved'],
  completed: ['pill-green', 'Completed'],
  delivered: ['pill-ink', 'Delivered'],
  packed: ['pill-amber', 'Packed'],
  shipped: ['pill-brand', 'Shipped'],
  ready: ['pill-muted', 'To pack'],
  verifying: ['pill-amber', 'Verifying'],
  pending: ['pill-amber', 'Pending'],
  due: ['pill-amber', 'Due'],
  overdue: ['pill-danger', 'Overdue'],
  rejected: ['pill-danger', 'Rejected'],
  cancelled: ['pill-muted', 'Cancelled'],
  upcoming: ['pill-muted', 'Upcoming'],
  active: ['pill-brand', 'Active'],
};
// A payment the admin undid is stored as rejected with this reason; show it as Cancelled, not Rejected.
const CANCELLED_REASON = 'Cancelled by admin';
const payState = (p) => (p.status === 'rejected' && p.reject_reason === CANCELLED_REASON ? 'cancelled' : p.status);

const pill = (status, label) => {
  const [cls, text] = STATUS_PILL[status] || ['pill-muted', status];
  return `<span class="pill ${cls}">${label || text}</span>`;
};

const ordinal = (n) => n + ([11, 12, 13].includes(n % 100) ? 'th' : { 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th');

// Shop picture URL with a version, so a newly uploaded picture shows at once instead of the browser's saved copy.
const MEDIA_KEYS = { qr: 'qr_path', logo: 'logo_path', mark: 'mark_path', side: 'side_path' };
const mediaUrl = (S, key) => `/media/${key}?v=${String(S[MEDIA_KEYS[key]] || '').replace(/^.*\//, '').slice(0, 8)}`;

function locals(req, res, next) {
  const L = res.locals;
  L.S = settings();
  L.media = (key) => mediaUrl(L.S, key);
  L.inr = inr;
  L.inr2 = inr2;
  L.phoneFmt = phoneFmt;
  L.fmtDate = fmtDate;
  L.fmtDateTime = fmtDateTime;
  L.shortLabel = c.shortLabel;
  L.longLabel = c.longLabel;
  L.addMonths = c.addMonths;
  L.icon = icon;
  L.pill = pill;
  L.payState = payState;
  L.ordinal = ordinal;
  L.fillTpl = fillTpl;
  L.pendingCount = 0;
  L.waLink = waLink;
  L.waBusiness = waBusiness;
  L.assetV = ASSET_V;
  L.path = req.path;
  L.appUrl = (process.env.APP_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
  L.title = '';
  L.nav = null;
  L.back = null;
  L.flash = null;
  if (req.cookies.flash) {
    try {
      L.flash = JSON.parse(req.cookies.flash);
    } catch {
      /* ignore */
    }
    res.clearCookie('flash', { path: '/' });
  }
  res.flash = (type, msg) => res.cookie('flash', JSON.stringify({ type, msg }), { httpOnly: true, sameSite: 'lax', path: '/', maxAge: 60000 });
  // Render a view, then wrap it in its layout.
  res.page = (view, data = {}) => {
    const d = { ...res.locals, ...data };
    req.app.render(view, d, (err, body) => {
      if (err) return next(err);
      const layout = d.layout === false ? null : d.layout || 'layout_customer';
      if (!layout) return res.send(body);
      req.app.render(layout, { ...d, body }, (e, html) => (e ? next(e) : res.send(html)));
    });
  };
  next();
}

module.exports = { CANCELLED_REASON, locals, inr, inr2, phoneFmt, fmtDate, fmtDateTime, fillTpl, waLink, waBusiness, icon };
