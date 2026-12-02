import nodemailer from 'nodemailer';

const escapeHtml = (value = '') => String(value).replace(/[&<>"']/g, (character) => ({
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
}[character]));

const validateWebUrl = (value, label) => {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${label} must be a valid HTTP or HTTPS URL.`);
  }
  if (!['http:', 'https:'].includes(url.protocol)) {
    throw new Error(`${label} must use HTTP or HTTPS.`);
  }
  return url.toString();
};

export const renderEmailTemplate = (content) => {
  const siteUrl = validateWebUrl(getFrontendBaseUrl(), 'Frontend URL');
  const safeSiteUrl = escapeHtml(siteUrl);
  const safeLogoUrl = escapeHtml(new URL('/logo.png', siteUrl).toString());
  return `<!doctype html>
    <html lang="en">
      <head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
      <body style="margin:0;padding:0;background-color:#f1f5f9;color:#334155;font-family:Arial,Helvetica,sans-serif">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#f1f5f9" style="width:100%;margin:0 auto;background-color:#f1f5f9">
          <tr><td align="center" style="padding:24px 12px">
            <table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" bgcolor="#ffffff" style="width:100%;max-width:600px;margin:0 auto;border:1px solid #e2e8f0;border-radius:12px;background-color:#ffffff">
              <tr><td bgcolor="#0f172a" style="padding:18px 24px;border-bottom:3px solid #d97706;background-color:#0f172a">
                <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse">
                  <tr>
                    <td valign="middle" width="52" style="width:52px;padding-right:12px">
                      <a href="${safeSiteUrl}" style="display:block;text-decoration:none">
                        <span style="display:inline-block;background-color:#ffffff;border-radius:8px;padding:4px;line-height:0">
                          <img src="${safeLogoUrl}" alt="JobBridge Africa" width="40" height="40" style="display:block;width:40px;height:40px;border:0">
                        </span>
                      </a>
                    </td>
                    <td valign="middle" style="font-family:Arial,Helvetica,sans-serif">
                      <p style="margin:0;color:#ffffff;font-size:18px;line-height:1.2;font-weight:bold">JobBridge <span style="color:#facc15">Africa</span></p>
                      <p style="margin:3px 0 0;color:#cbd5e1;font-size:12px;line-height:1.3">Connecting Africa's Talent</p>
                    </td>
                  </tr>
                </table>
              </td></tr>
              <tr><td style="padding:24px;font-size:15px;line-height:1.6;color:#334155">
                ${content}
              </td></tr>
              <tr><td style="padding:18px 24px;border-top:1px solid #e2e8f0;background-color:#f8fafc;font-size:13px;line-height:1.5;color:#64748b">
                <p style="margin:0 0 6px">© ${new Date().getFullYear()} JobBridge Africa</p>
                <p style="margin:0"><a href="${safeSiteUrl}" style="color:#b45309;text-decoration:underline">Visit JobBridge Africa</a> · <a href="mailto:info@jobbridgeafrica.com" style="color:#b45309;text-decoration:underline">Contact support</a></p>
              </td></tr>
            </table>
          </td></tr>
        </table>
      </body>
    </html>`;
};

export const formatEmailFrom = (value) => {
  const configuredFrom = String(value || '').trim();
  if (!configuredFrom || /[\r\n]/.test(configuredFrom)) {
    throw new Error('Email sender must be a valid address without line breaks.');
  }
  const openingBracket = configuredFrom.indexOf('<');
  const closingBracket = configuredFrom.indexOf('>');
  const hasAngleBracket = openingBracket >= 0 || closingBracket >= 0;
  if (hasAngleBracket && (
    openingBracket < 0
    || closingBracket < openingBracket
    || openingBracket !== configuredFrom.lastIndexOf('<')
    || closingBracket !== configuredFrom.lastIndexOf('>')
    || closingBracket !== configuredFrom.length - 1
  )) {
    throw new Error('Email sender must have a valid address and optional display name.');
  }
  const displayName = openingBracket > 0
    ? configuredFrom.slice(0, openingBracket).trim()
    : '';
  if (displayName) return configuredFrom;

  const address = hasAngleBracket
    ? configuredFrom.slice(openingBracket + 1, closingBracket).trim()
    : configuredFrom;
  if (!address) throw new Error('Email sender address is missing.');
  return `"JobBridge Africa" <${address}>`;
};

export const getEmailFromAddress = (provider = 'smtp') => {
  const configuredFrom = provider === 'resend'
    ? process.env.RESEND_FROM
      || process.env.EMAIL_FROM
      || process.env.SMTP_FROM
      || process.env.EMAIL_USER
    : process.env.SMTP_FROM
      || process.env.EMAIL_FROM
      || process.env.EMAIL_USER;
  return formatEmailFrom(configuredFrom || 'info@jobbridgeafrica.com');
};

export const isEmailConfigured = () =>
  Boolean(process.env.RESEND_API_KEY?.trim()
    || (process.env.EMAIL_USER?.trim() && process.env.EMAIL_PASS?.trim()));

export const getFrontendBaseUrl = () => {
  const configuredFrontendUrl = [
    process.env.FRONTEND_URL,
    process.env.CLIENT_URL,
    process.env.APP_URL,
  ].map((url) => url?.trim()).find(Boolean);
  const isProduction = process.env.NODE_ENV === 'production'
    || process.env.RENDER === 'true'
    || Boolean(process.env.RENDER_SERVICE_ID);
  return configuredFrontendUrl
    || (isProduction ? 'https://jobbridgeafrica.com' : 'http://localhost:5173');
};

export const getBackendBaseUrl = () => {
  const configuredBackendUrl = [
    process.env.BACKEND_URL,
    process.env.RENDER_EXTERNAL_URL,
  ].map((url) => url?.trim()).find(Boolean);
  const isProduction = process.env.NODE_ENV === 'production'
    || process.env.RENDER === 'true'
    || Boolean(process.env.RENDER_SERVICE_ID);
  return configuredBackendUrl
    || (isProduction ? 'https://jobbridge-backend.onrender.com' : 'http://localhost:4000');
};

export const createPasswordResetUrl = (resetToken) => {
  const frontendUrl = getFrontendBaseUrl();
  return new URL(`/reset-password/${encodeURIComponent(resetToken)}`, frontendUrl).toString();
};

export const createJobAlertUnsubscribeApiUrl = (token) => {
  if (!token) throw new Error('Job alert unsubscribe token is required.');
  const url = new URL('/api/job-alerts/unsubscribe', getBackendBaseUrl());
  url.searchParams.set('token', token);
  return url.toString();
};

export const createJobAlertUnsubscribeUrl = (token) => {
  if (!token) throw new Error('Job alert unsubscribe token is required.');
  const url = new URL('/unsubscribe-job-alerts', getFrontendBaseUrl());
  url.searchParams.set('token', token);
  return url.toString();
};

const postedTimeFor = (value) => {
  const postedAt = new Date(value);
  if (!value || Number.isNaN(postedAt.getTime())) return 'Posted recently';
  const hours = Math.max(0, Math.floor((Date.now() - postedAt.getTime()) / (60 * 60 * 1000)));
  if (hours < 1) {
    const minutes = Math.max(1, Math.floor((Date.now() - postedAt.getTime()) / (60 * 1000)));
    return `Posted ${minutes} minute${minutes === 1 ? '' : 's'} ago`;
  }
  if (hours < 24) return `Posted ${hours} hour${hours === 1 ? '' : 's'} ago`;
  const days = Math.floor(hours / 24);
  return `Posted ${days} day${days === 1 ? '' : 's'} ago`;
};

const digestText = (value, limit = 420) => {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  if (text.length <= limit) return text;
  const excerpt = text.slice(0, limit);
  const boundary = excerpt.lastIndexOf(' ');
  return `${excerpt.slice(0, boundary > limit * 0.6 ? boundary : limit).trim()}…`;
};

const getEmailDeliveryTimeoutMs = () => {
  const configuredTimeout = Number(process.env.EMAIL_DELIVERY_TIMEOUT_MS);
  return Number.isFinite(configuredTimeout) && configuredTimeout > 0
    ? Math.min(configuredTimeout, 120000)
    : 20000;
};

const logEmailDeliveryFailure = (provider, error) => {
  const details = {
    provider,
    code: typeof error.code === 'string' ? error.code : error.name || 'EMAIL_DELIVERY_FAILED',
    message: error.message,
  };
  if (error.command) details.command = error.command;
  if (error.responseCode) details.responseCode = error.responseCode;
  if (error.statusCode) details.statusCode = error.statusCode;
  if (provider === 'smtp') {
    const port = Number(process.env.EMAIL_PORT || 465);
    details.host = process.env.EMAIL_HOST || 'smtp.zoho.com';
    details.port = port;
    details.secure = process.env.EMAIL_SECURE
      ? process.env.EMAIL_SECURE === 'true'
      : port === 465;
  }
  console.error('Email delivery failed', details);
};

const digestListingUrl = (job) => {
  const id = job._id || job.id;
  if (!id) throw new Error('Job digest entries must have an ID.');
  return new URL(
    `/jobs/${encodeURIComponent(id)}`,
    validateWebUrl(getFrontendBaseUrl(), 'Frontend URL'),
  ).toString();
};

export const sendJobDigestEmail = async ({
  recipient,
  name,
  jobs,
  unsubscribeUrl,
  listUnsubscribeUrl,
  context = 'These roles were selected using the skills, experience, and work preferences on your profile.',
  subject,
}) => {
  if (!recipient || !Array.isArray(jobs) || !jobs.length || !unsubscribeUrl || !listUnsubscribeUrl) {
    throw new Error('A job digest requires a recipient, matching roles, and working unsubscribe URLs.');
  }
  const safeName = escapeHtml(name || 'there');
  const safeContext = escapeHtml(context);
  const safeUnsubscribeUrl = escapeHtml(validateWebUrl(unsubscribeUrl, 'Job digest unsubscribe URL'));
  const safeListUnsubscribeUrl = validateWebUrl(
    listUnsubscribeUrl,
    'Job digest one-click unsubscribe URL',
  );
  const entries = jobs.map(({ job }) => {
    if (!job) throw new Error('Job digest entries must include a job.');
    const title = escapeHtml(job.title || 'Job opportunity');
    const company = escapeHtml(job.companyName || 'Company not listed');
    const location = escapeHtml(job.location || 'Location not specified');
    const mode = escapeHtml(job.workplaceType || (job.isRemote ? 'Remote' : 'Not specified'));
    const type = escapeHtml(job.jobType || 'Not specified');
    const level = escapeHtml(job.seniority || 'Not specified');
    const compensationValue = job.salary || job.salaryRange;
    const compensation = compensationValue
      ? `${escapeHtml(compensationValue)}${job.salaryCurrency ? ` ${escapeHtml(job.salaryCurrency)}` : ''}`
      : 'Not listed';
    const posted = postedTimeFor(job.pubDate || job.createdAt);
    const highlights = digestText(
      job.responsibilities || job.fullDescription || job.description || job.excerpt || 'View the listing for role details.',
    );
    const tags = [...new Set([...(job.tags || []), ...(job.categories || [])])]
      .filter(Boolean)
      .slice(0, 8);
    const url = digestListingUrl(job);
    const safeUrl = escapeHtml(url);
    const safeHighlights = escapeHtml(highlights);
    const tagText = tags.length ? tags.join(', ') : 'Not specified';
    const htmlTags = tags.map((tag) => `<span style="display:inline-block;margin:3px;padding:4px 8px;border-radius:12px;background:#f1f5f9;color:#334155">${escapeHtml(tag)}</span>`).join('');
    return {
      text: [
        `${job.title || 'Job opportunity'} — ${job.companyName || 'Company not listed'}`,
        posted,
        `Location: ${job.location || 'Not specified'} · ${job.workplaceType || (job.isRemote ? 'Remote' : 'Not specified')}`,
        `Type: ${job.jobType || 'Not specified'} · Level: ${job.seniority || 'Not specified'} · Compensation: ${compensationValue || 'Not listed'}${job.salaryCurrency ? ` ${job.salaryCurrency}` : ''}`,
        `Highlights: ${highlights}`,
        `Skills / domain: ${tagText}`,
        `Apply ↗: ${url}`,
      ].join('\n'),
      html: `<article style="margin:0 0 16px;padding:20px;border:1px solid #e2e8f0;border-radius:10px;background-color:#ffffff">
        <p style="margin:0;color:#64748b;font-size:13px">${escapeHtml(posted)}</p>
        <h2 style="margin:8px 0;color:#0f172a;font-size:20px;line-height:1.3"><a href="${safeUrl}" style="color:#0f172a;text-decoration:none">${title}</a></h2>
        <p style="margin:0 0 12px;color:#334155;font-weight:bold">${company}</p>
        <p style="margin:0 0 12px"><strong>Location:</strong> ${location} · ${mode}<br>
          <strong>Type:</strong> ${type} · <strong>Level:</strong> ${level}<br>
          <strong>Compensation:</strong> ${compensation}</p>
        <p style="margin:0 0 12px"><strong>Responsibilities / highlights:</strong> ${safeHighlights}</p>
        <p style="margin:0 0 16px"><strong>Skills / domain:</strong> ${htmlTags || escapeHtml(tagText)}</p>
        <p style="margin:0"><a href="${safeUrl}" style="display:inline-block;padding:11px 16px;border-radius:8px;background-color:#d97706;color:#ffffff;text-decoration:none;font-weight:700">View role &amp; apply</a></p>
      </article>`,
    };
  });
  const text = [
    `Hello ${name || 'there'},`,
    '',
    context,
    '',
    ...entries.map((entry) => entry.text),
    '',
    `Unsubscribe from these alerts: ${unsubscribeUrl}`,
  ].join('\n\n');
  const html = renderEmailTemplate(`<h1 style="margin:0 0 16px;color:#0f172a;font-size:24px;line-height:1.3">Roles that fit your profile</h1>
    <p style="margin:0 0 12px">Hello ${safeName},</p>
    <p style="margin:0 0 20px">${safeContext}</p>
    ${entries.map((entry) => entry.html).join('')}
    <hr style="border:0;border-top:1px solid #e2e8f0;margin:24px 0">
    <p style="margin:0;font-size:13px;color:#64748b">You received this because you opted in to personalized JobBridge Africa job alerts. <a href="${safeUnsubscribeUrl}" style="color:#b45309">Unsubscribe from email alerts</a>.</p>`);

  return sendTransactionalEmail({
    to: recipient,
    subject: subject || `Job matches for your profile (${jobs.length})`,
    text,
    html,
    headers: {
      'List-Unsubscribe': `<${safeListUnsubscribeUrl.toString()}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    },
  });
};

export const sendSimilarJobsEmail = async (options) => sendJobDigestEmail({
  ...options,
  subject: 'Similar job matches for you',
  context: 'Because you recently applied for a role, these other opportunities match your profile.',
});

const createTransporter = () => {
  const emailFrom = getEmailFromAddress('smtp');
  const emailHost = process.env.EMAIL_HOST || 'smtp.zoho.com';
  const emailUser = process.env.EMAIL_USER?.trim();
  const emailPass = process.env.EMAIL_PASS;
  if (!emailHost || !emailFrom || !emailUser || !emailPass) {
    throw new Error('SMTP delivery is not configured (EMAIL_USER and EMAIL_PASS are required).');
  }

  const port = Number(process.env.EMAIL_PORT || 465);
  const timeoutMs = getEmailDeliveryTimeoutMs();
  return nodemailer.createTransport({
    host: emailHost,
    port,
    secure: process.env.EMAIL_SECURE
      ? process.env.EMAIL_SECURE === 'true'
      : port === 465,
    auth: {
      user: emailUser,
      pass: emailPass,
    },
    connectionTimeout: Math.min(10000, timeoutMs),
    greetingTimeout: Math.min(10000, timeoutMs),
    socketTimeout: Math.min(15000, timeoutMs),
  });
};

const sendSmtpEmail = async (message) => {
  let transporter;
  try {
    const from = getEmailFromAddress('smtp');
    transporter = createTransporter();
    return await transporter.sendMail({ ...message, from });
  } catch (error) {
    logEmailDeliveryFailure('smtp', error);
    throw error;
  } finally {
    transporter?.close();
  }
};

const sendTransactionalEmail = async (message) => {
  const usesResend = Boolean(process.env.RESEND_API_KEY?.trim());
  if (usesResend) {
    try {
      const from = getEmailFromAddress('resend');
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ ...message, from }),
        signal: AbortSignal.timeout(getEmailDeliveryTimeoutMs()),
      });
      if (!response.ok) {
        const error = new Error(`Email delivery provider returned HTTP ${response.status}.`);
        error.code = 'RESEND_HTTP_ERROR';
        error.statusCode = response.status;
        throw error;
      }
      return await response.json();
    } catch (error) {
      logEmailDeliveryFailure('resend', error);
      throw error;
    }
  }
  return sendSmtpEmail(message);
};

export const sendEmployerApplicationNotification = async ({ recipient, job, applicant, application }) => {
  if (!recipient) throw new Error('Employer notification recipient is not configured.');
  const name = escapeHtml(applicant.name);
  const email = escapeHtml(applicant.email);
  const phone = escapeHtml(applicant.phone || 'Not provided');
  const country = escapeHtml(applicant.country || 'Not provided');
  const summary = escapeHtml(applicant.bio || 'Not provided');
  const skills = applicant.skills?.length
    ? applicant.skills.map(escapeHtml).join(', ')
    : 'Not provided';
  const education = applicant.education?.length
    ? applicant.education.map((item) => [
      item.degree,
      item.field,
      item.school,
      [item.startYear, item.endYear].filter(Boolean).join('–'),
    ].filter(Boolean).map(escapeHtml).join(' · ')).join('\n')
    : 'Not provided';
  const experience = applicant.experience?.length
    ? applicant.experience.map((item) => [
      item.position,
      item.company,
      [item.startDate, item.endDate].filter(Boolean).join('–'),
      item.description,
    ].filter(Boolean).map(escapeHtml).join(' · ')).join('\n\n')
    : 'Not provided';
  const coverLetter = escapeHtml(application.coverLetter || 'No cover letter provided.');
  const resumeUrl = application.resumeUrl ? escapeHtml(application.resumeUrl) : '';
  const tailoredSections = application.tailoredCv?.sections;
  const tailoredSummary = tailoredSections?.summary
    ? escapeHtml(tailoredSections.summary)
    : '';
  const tailoredExperience = Array.isArray(tailoredSections?.experience)
    ? tailoredSections.experience.map((role) => {
      const heading = [role.title, role.company, role.dates, role.location].filter(Boolean).map(escapeHtml).join(' · ');
      const bullets = (role.bullets || []).map((bullet) => bullet.editedText || (bullet.accepted ? bullet.tailoredBullet : bullet.sourceBullet))
        .filter(Boolean)
        .map((bullet) => `<li>${escapeHtml(bullet)}</li>`)
        .join('');
      return `<p><strong>${heading}</strong></p><ul>${bullets}</ul>`;
    }).join('')
    : '';

  return sendSmtpEmail({
    to: recipient,
    subject: `New application: ${job.title} — ${applicant.name}`,
    text: [
      `A new application was submitted for ${job.title} at ${job.companyName}.`,
      `Applicant: ${applicant.name} (${applicant.email})`,
      `Phone: ${applicant.phone || 'Not provided'}`,
      `Country: ${applicant.country || 'Not provided'}`,
      `Summary: ${applicant.bio || 'Not provided'}`,
      `Skills: ${applicant.skills?.join(', ') || 'Not provided'}`,
      `Education:\n${applicant.education?.map((item) => [item.degree, item.field, item.school, item.endYear].filter(Boolean).join(' · ')).join('\n') || 'Not provided'}`,
      `Experience:\n${applicant.experience?.map((item) => [item.position, item.company, item.description].filter(Boolean).join(' · ')).join('\n') || 'Not provided'}`,
      `Resume: ${application.resumeUrl || (tailoredSections ? 'Job-specific tailored CV is available in the employer dashboard.' : 'Not provided')}`,
      ...(tailoredSections ? [
        `Tailored CV summary: ${tailoredSections.summary || 'Not provided'}`,
        `Tailored CV experience:\n${tailoredSections.experience?.map((role) => [
          [role.title, role.company, role.dates].filter(Boolean).join(' · '),
          ...(role.bullets || []).map((bullet) => bullet.editedText || (bullet.accepted ? bullet.tailoredBullet : bullet.sourceBullet)),
        ].filter(Boolean).join('\n')).join('\n\n') || 'Not provided'}`,
      ] : []),
      `Cover letter: ${application.coverLetter || 'No cover letter provided.'}`,
    ].join('\n'),
    html: renderEmailTemplate(`<h1 style="margin:0 0 16px;color:#0f172a;font-size:22px">New application for ${escapeHtml(job.title)}</h1>
      <p><strong>Applicant:</strong> ${name} (${email})</p>
      <p><strong>Phone:</strong> ${phone}<br><strong>Country:</strong> ${country}</p>
      <p><strong>Summary:</strong> ${summary}</p>
      <p><strong>Skills:</strong> ${skills}</p>
      <h3 style="color:#0f172a">Education</h3><p>${education.replace(/\n/g, '<br>')}</p>
      <h3 style="color:#0f172a">Experience</h3><p>${experience.replace(/\n/g, '<br>')}</p>
      <p><strong>Resume:</strong> ${resumeUrl ? `<a href="${resumeUrl}" style="color:#b45309">View candidate resume</a>` : tailoredSections ? 'A job-specific tailored CV is available in the employer dashboard.' : 'Not provided'}</p>
      ${tailoredSummary ? `<h3 style="color:#0f172a">Tailored CV summary</h3><p>${tailoredSummary}</p>` : ''}
      ${tailoredExperience ? `<h3 style="color:#0f172a">Tailored CV experience</h3>${tailoredExperience}` : ''}
      <h3 style="color:#0f172a">Cover letter</h3><p>${coverLetter.replace(/\n/g, '<br>')}</p>`),
  });
};

export const sendPasswordResetEmail = async ({ recipient, name, resetUrl }) => {
  if (!recipient || !resetUrl) {
    throw new Error('Password reset email requires a recipient and reset URL.');
  }
  const safeName = escapeHtml(name || 'there');
  const safeUrl = escapeHtml(validateWebUrl(resetUrl, 'Password reset URL'));

  return sendTransactionalEmail({
    to: recipient,
    subject: 'Reset your JobBridge Africa password',
    text: [
      `Hello ${name || 'there'},`,
      '',
      'We received a request to reset the password for your JobBridge Africa account.',
      `Use this link to choose a new password: ${resetUrl}`,
      '',
      'This link expires in 60 minutes and can only be used once. If you did not request this, you can ignore this email.',
    ].join('\n'),
    html: renderEmailTemplate(`<h1 style="margin:0 0 16px;color:#0f172a;font-size:22px">Reset your password</h1>
      <p>Hello ${safeName},</p>
      <p>We received a request to reset the password for your JobBridge Africa account.</p>
      <p style="margin:24px 0"><a href="${safeUrl}" style="display:inline-block;padding:12px 18px;border-radius:8px;background-color:#d97706;color:#ffffff;text-decoration:none;font-weight:700">Choose a new password</a></p>
      <p style="margin:0;color:#64748b;font-size:14px">This link expires in 60 minutes and can only be used once. If you did not request this, you can ignore this email.</p>`),
  });
};

export const sendEmailVerification = async ({ recipient, name, verificationUrl }) => {
  if (!recipient || !verificationUrl) {
    throw new Error('Email verification requires a recipient and verification URL.');
  }
  const safeName = escapeHtml(name || 'there');
  const safeUrl = escapeHtml(validateWebUrl(verificationUrl, 'Email verification URL'));

  return sendTransactionalEmail({
    to: recipient,
    subject: 'Verify your JobBridge Africa email',
    text: [
      `Hello ${name || 'there'},`,
      '',
      'Confirm your email address to activate your JobBridge Africa account.',
      `Verify your email: ${verificationUrl}`,
      '',
      'This link expires in 24 hours. If you did not create an account, you can ignore this email.',
    ].join('\n'),
    html: renderEmailTemplate(`<h1 style="margin:0 0 16px;color:#0f172a;font-size:22px">Verify your email</h1>
      <p>Hello ${safeName},</p>
      <p>Confirm your email address to activate your JobBridge Africa account.</p>
      <p style="margin:24px 0"><a href="${safeUrl}" style="display:inline-block;padding:12px 18px;border-radius:8px;background-color:#d97706;color:#ffffff;text-decoration:none;font-weight:700">Verify your email</a></p>
      <p style="margin:0;color:#64748b;font-size:14px">This link expires in 24 hours. If you did not create an account, you can ignore this email.</p>`),
  });
};
