const path = require('node:path');
const express = require('express');
const helmet = require('helmet');
const compression = require('compression');
const multer = require('multer');
const { one, run } = require('./db');
const auth = require('./auth');
const view = require('./view');
const { nowStamp } = require('./chit');

const IS_PROD = process.env.NODE_ENV === 'production';
const app = express();
app.set('trust proxy', 1);
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, '..', 'views'));
if (IS_PROD) app.set('view cache', true);
app.disable('x-powered-by');

app.use(
  helmet({
    contentSecurityPolicy: {
      useDefaults: true,
      directives: {
        'script-src': ["'self'"],
        'style-src': ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
        'font-src': ["'self'", 'https://fonts.gstatic.com'],
        'img-src': ["'self'", 'data:', 'blob:'],
        'form-action': ["'self'", 'https://wa.me', 'https://api.whatsapp.com'],
        'upgrade-insecure-requests': IS_PROD ? [] : null,
      },
    },
    hsts: IS_PROD,
    crossOriginEmbedderPolicy: false,
  })
);
app.use(compression());
app.use('/static', express.static(path.join(__dirname, '..', 'public'), { maxAge: IS_PROD ? '30d' : 0 }));
app.get('/healthz', (req, res) => res.type('text').send('ok'));

app.use(express.urlencoded({ extended: false, limit: '100kb' }));
app.use(auth.parseCookies);
app.use(auth.loadSessions);
app.use(auth.csrf);
app.use(view.locals);

app.use('/admin', require('./routes/admin'));
app.use(require('./routes/customer'));

app.use((req, res) => res.status(404).page('error', { title: 'Not found', message: 'This page does not exist.', layout: req.path.startsWith('/admin') && req.admin ? 'layout_admin' : 'layout_customer' }));

app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  let status = 500;
  let message = 'Something went wrong. Please try again.';
  if (err instanceof multer.MulterError) {
    status = 400;
    message = err.code === 'LIMIT_FILE_SIZE' ? 'That file is too big. Please upload an image under 5 MB.' : 'The upload could not be read. Please try again.';
  } else {
    console.error(err);
  }
  res.status(status);
  if (typeof res.page === 'function') return res.page('error', { title: 'Error', message, layout: 'layout_customer' });
  res.send(message);
});

// First admin from env, only when there is none yet.
(async () => {
  const count = one('SELECT COUNT(*) AS n FROM admins').n;
  if (count === 0 && process.env.ADMIN_EMAIL && process.env.ADMIN_PASSWORD) {
    run('INSERT INTO admins (name, email, password_hash, created_at) VALUES (?, ?, ?, ?)', 'Admin', process.env.ADMIN_EMAIL, await auth.hashPassword(process.env.ADMIN_PASSWORD), nowStamp());
    console.log(`Created admin ${process.env.ADMIN_EMAIL}`);
  } else if (count === 0) {
    console.warn('No admin yet: set ADMIN_EMAIL and ADMIN_PASSWORD and restart.');
  }
})();

const port = Number(process.env.PORT || 3000);
app.listen(port, () => console.log(`Chakra Diwali Fund running on http://localhost:${port}`));
require('./jobs').start();
