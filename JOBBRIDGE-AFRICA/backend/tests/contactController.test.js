import assert from 'node:assert/strict';
import test from 'node:test';
import { sendContactEmail } from '../controllers/contactController.js';

test('sends contact notification and auto-reply through Resend when configured', async () => {
  const previousApiKey = process.env.RESEND_API_KEY;
  const previousFrom = process.env.RESEND_FROM;
  const previousSmtpFrom = process.env.SMTP_FROM;
  const previousEmailFrom = process.env.EMAIL_FROM;
  const previousAdminEmail = process.env.ADMIN_EMAIL;
  const previousRecaptchaSecret = process.env.RECAPTCHA_SECRET_KEY;
  const previousNodeEnv = process.env.NODE_ENV;
  const previousFetch = globalThis.fetch;
  const requests = [];
  process.env.RESEND_API_KEY = 'test-resend-key';
  process.env.RESEND_FROM = 'verified@example.com';
  delete process.env.SMTP_FROM;
  delete process.env.EMAIL_FROM;
  process.env.ADMIN_EMAIL = 'info@jobbridgeafrica.com';
  delete process.env.RECAPTCHA_SECRET_KEY;
  process.env.NODE_ENV = 'test';
  globalThis.fetch = async (url, options) => {
    requests.push({ url, options });
    return { ok: true, status: 200, text: async () => '' };
  };

  const response = {
    statusCode: null,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };

  try {
    await sendContactEmail({
      body: {
        name: 'Test Candidate',
        email: 'candidate@example.com',
        subject: 'Support request',
        message: 'Please help.',
      },
      headers: {},
      ip: '127.0.0.1',
    }, response, (error) => {
      if (error) throw error;
    });

    assert.equal(response.statusCode, 200);
    assert.equal(response.body.success, true);
    assert.equal(response.body.transport, 'resend-api');
    assert.equal(requests.length, 2);
    assert.ok(requests.every(({ url }) => url === 'https://api.resend.com/emails'));
    assert.ok(requests.every(({ options }) => options.headers.Authorization === 'Bearer test-resend-key'));

    const adminMail = JSON.parse(requests[0].options.body);
    assert.equal(adminMail.from, '"JobBridge Africa" <verified@example.com>');
    assert.deepEqual(adminMail.to, ['info@jobbridgeafrica.com']);
    assert.equal(adminMail.reply_to, 'candidate@example.com');

    const autoReply = JSON.parse(requests[1].options.body);
    assert.equal(autoReply.from, '"JobBridge Africa" <verified@example.com>');
    assert.deepEqual(autoReply.to, ['candidate@example.com']);
    assert.equal(autoReply.reply_to, 'info@jobbridgeafrica.com');
    for (const message of [adminMail, autoReply]) {
      assert.match(message.html, /bgcolor="#0f172a"/);
      assert.match(message.html, /border-bottom:3px solid #d97706/);
      assert.match(message.html, /src="http:\/\/localhost:5173\/logo\.png" alt="JobBridge Africa" width="48" height="48"/);
      assert.match(message.html, /border:0;object-fit:contain/);
      assert.doesNotMatch(message.html, /email-logo\.png/);
      assert.doesNotMatch(message.html, /<img[^>]+border-radius:8px/);
      assert.match(message.html, /JobBridge <span style="color:#facc15">Africa<\/span>/);
      assert.match(message.html, /Connecting Africa's Talent/);
      assert.doesNotMatch(message.html, /#16a34a|#15803d/);
    }
    assert.match(autoReply.html, /color:#0f172a/);
    assert.match(autoReply.html, /background-color:#d97706;color:#ffffff;font-weight:700/);
  } finally {
    globalThis.fetch = previousFetch;
    if (previousApiKey === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = previousApiKey;
    if (previousFrom === undefined) delete process.env.RESEND_FROM;
    else process.env.RESEND_FROM = previousFrom;
    if (previousSmtpFrom === undefined) delete process.env.SMTP_FROM;
    else process.env.SMTP_FROM = previousSmtpFrom;
    if (previousEmailFrom === undefined) delete process.env.EMAIL_FROM;
    else process.env.EMAIL_FROM = previousEmailFrom;
    if (previousAdminEmail === undefined) delete process.env.ADMIN_EMAIL;
    else process.env.ADMIN_EMAIL = previousAdminEmail;
    if (previousRecaptchaSecret === undefined) delete process.env.RECAPTCHA_SECRET_KEY;
    else process.env.RECAPTCHA_SECRET_KEY = previousRecaptchaSecret;
    if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousNodeEnv;
  }
});
