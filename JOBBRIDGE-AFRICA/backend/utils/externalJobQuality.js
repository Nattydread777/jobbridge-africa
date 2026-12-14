const SHORTENER_HOSTS = new Set([
  'bit.ly',
  'cutt.ly',
  'goo.gl',
  'is.gd',
  'rb.gy',
  'rebrand.ly',
  't.co',
  'tinyurl.com',
]);

const REQUIRED_FEE_PATTERN = /\b(?:application|registration|recruitment|processing|training)\s+fee\b|\bpay\s+(?:a|the|an)?\s*(?:fee|deposit)\s+(?:to|before|for)\s+(?:apply|application|secure|continue)\b|\bpayment\s+required\s+to\s+apply\b|\bsend\s+money\s+to\s+(?:apply|secure|confirm)\b/i;
const CREDENTIAL_REQUEST_PATTERN = /\b(?:send|share|provide)\s+(?:your\s+)?(?:password|login credentials|banking credentials|one[- ]time password|otp)\b/i;

const isPrivateHostname = (hostname) => (
  hostname === 'localhost'
  || hostname.endsWith('.localhost')
  || hostname.endsWith('.local')
  || hostname === '::1'
  || /^127\./.test(hostname)
  || /^10\./.test(hostname)
  || /^192\.168\./.test(hostname)
  || /^172\.(?:1[6-9]|2\d|3[01])\./.test(hostname)
);

export const evaluateExternalJobQuality = (job) => {
  const text = `${job.title || ''} ${job.description || ''} ${job.applicationInstructions || ''}`;
  const qualityFlags = [];
  let lowTrust = false;

  if (String(job.description || '').trim().length < 80) {
    qualityFlags.push('thin_description');
  }
  const feeText = text.replace(
    /\b(?:no|without|zero)\s+(?:(?:application|registration|recruitment|processing|training)\s+)?fees?\b/gi,
    '',
  );
  if (REQUIRED_FEE_PATTERN.test(feeText)) {
    qualityFlags.push('applicant_fee_required');
    lowTrust = true;
  }
  if (CREDENTIAL_REQUEST_PATTERN.test(text)) {
    qualityFlags.push('credential_request');
    lowTrust = true;
  }

  let applicationUrl;
  try {
    applicationUrl = new URL(String(job.applicationLink || ''));
    if (!['http:', 'https:'].includes(applicationUrl.protocol)) {
      qualityFlags.push('invalid_application_url');
      lowTrust = true;
    } else {
      const hostname = applicationUrl.hostname.toLowerCase();
      if (applicationUrl.username || applicationUrl.password) {
        qualityFlags.push('embedded_url_credentials');
        lowTrust = true;
      } else if (isPrivateHostname(hostname)) {
        qualityFlags.push('private_application_host');
        lowTrust = true;
      } else if ([...SHORTENER_HOSTS].some((shortener) => (
        hostname === shortener || hostname.endsWith(`.${shortener}`)
      ))) {
        qualityFlags.push('shortened_application_url');
        lowTrust = true;
      }
    }
  } catch {
    qualityFlags.push('invalid_application_url');
    lowTrust = true;
  }

  return {
    verificationStatus: lowTrust ? 'low_trust' : 'unverified',
    qualityFlags,
  };
};
