export const translations = {
  en: {
    brandTitle: 'CREWPAY | क्रू-पे',
    brandSub: 'AamDhanE Workforce & Statutory Payroll',
    langToggle: 'हिंदी',
    logout: 'Logout',
    backHome: '← Back to Portal Home',
    navOverview: 'Overview',
    navOnboarding: 'Onboarding',
    navPortals: 'Role Portals',
    navCompliance: 'Compliance',
    navWorker: 'Worker',
    navSupervisor: 'Supervisor',
    navHr: 'HR Admin',
    workerCtaShort: 'Worker Login',
    heroEyebrowPrefix: 'THIS',
    heroEyebrowScript: 'is',
    heroHeadlineTop: 'CREWPAY',
    heroHeadlineBottom: 'AAMDHANE',
    heroSubtitle:
      'Transparent, DPDP-compliant workforce onboarding, Aadhaar-masked KYC verification, and statutory payroll across India’s client work sites.',
    heroSelectors: [
      {
        title: 'Worker OTP & DPDP Consent',
        detail:
          'Workers verify mobile numbers via Firebase SMS OTP, record timestamped DPDP Act 2023 consent, and set an optional 4-digit PIN.',
        ctaLabel: 'Open Worker Login',
        ctaTo: '/login/worker',
      },
      {
        title: 'On-Device Aadhaar Masking & KYC',
        detail:
          'Before upload, the canvas blacks out the first 8 digits & QR code and compresses documents cleanly to 20–100 KB.',
        ctaLabel: 'Upload KYC in Worker Portal',
        ctaTo: '/login/worker',
      },
      {
        title: 'Site Supervisor Screening & Joining',
        detail:
          'Site-scoped supervisors verify physical originals (max 2 send-backs) and mark Joined to assign AMD-SITE-YYYY-XXXX.',
        ctaLabel: 'Open Supervisor Login',
        ctaTo: '/login/supervisor',
      },
      {
        title: 'Statutory Payroll & PDF Slips',
        detail:
          'HR validates Salary_Sheet.csv (EPF ₹25k/₹15k, ESIC, PT, Minimum Wage), publishes idempotently, and reconciles bank UTRs.',
        ctaLabel: 'Open HR Admin Login',
        ctaTo: '/login/hr',
      },
    ],
    overlapLeftKicker: 'IN THE FIELD',
    overlapLeftDesc:
      'Built for basic Android phones over patchy networks: bilingual Hindi/English flows, 20–100 KB compressed uploads, and instant status tracking.',
    overlapLeftCta: 'Open Worker Portal',
    overlapRightKicker: 'ON PAYROLL',
    overlapRightDesc:
      'Effective-dated EPF, ESIC, PT, and Minimum Wage validation with immutable payroll rows, bank UTR reconciliation, and PDFKit slips.',
    overlapRightCta: 'Open HR Payroll Portal',
    missionKicker: 'GETTING IT DONE',
    missionStatement:
      'AT CREWPAY, WE’RE TRANSFORMING WORKFORCE PAYROLL EVERY DAY — WITH DPDP-FIRST KYC, ZERO UNMASKED AADHAAR STORAGE, AND AUDITABLE STATUTORY PRECISION.',
    missionCta: 'Start Worker Onboarding',
    editorialLeftTitle: 'Workers & Site Supervisors',
    editorialLeftBody:
      'Workers complete Part-I profile and Part-II masked KYC uploads in minutes. Supervisors check physical originals at their assigned site and mark Joining once HR clears documents.',
    editorialRightTitle: 'HR Verification & Payroll Engine',
    editorialRightBody:
      'HR verifies individual documents via short-lived signed URLs, enters government contract numbers for NAPS/NATS apprentices, validates Salary_Sheet.csv, and reconciles payouts.',
    workerCardTitle: '1. Worker Portal Login',
    workerCardDesc: 'Mobile OTP (SMS) or 4-digit PIN login for Part-I Profile, Part-II KYC Upload & PDF Payslips.',
    workerCardBtn: 'Open Worker Login',
    supervisorCardTitle: '2. Site Supervisor Login',
    supervisorCardDesc: 'Assigned site screening, physical original check (max 2 send-backs), and Joining / No-show marking.',
    supervisorCardBtn: 'Open Supervisor Login',
    hrCardTitle: '3. HR & Payroll Admin Login',
    hrCardDesc: 'Document verification, NAPS/NATS contract gate, CSV Payroll validation & Bank Reconciliation.',
    hrCardBtn: 'Open HR Login',
    statsKicker: 'Did You Know?',
    stats: [
      { value: '6,000+', label: 'Active workers/month baseline (modeled and indexed for 12,000/month scale)' },
      { value: '₹25,000', label: 'Effective-dated EPF wage ceiling from Sept 17, 2026 (legacy ₹15,000 preserved)' },
      { value: '20–100 KB', label: 'Strict compressed JPEG/PNG bounds with on-device Aadhaar 8-digit & QR masking' },
      { value: '100%', label: 'Append-only audit trail and locked financial rows on published payroll runs' },
    ],
    impactLead:
      'Built on PostgreSQL 16, Node.js/Express, React + Vite, PDFKit, and Firebase Phone Auth with zero mock data and strict Role-Based Access Control.',
    complianceRows: [
      ['Aadhaar & DPDP Safety', 'On-device canvas blacks out first 8 digits & QR code; server gate rejects >=5 consecutive digits, Verhoeff 12-digit numbers, or readable QR codes.'],
      ['AES-256-GCM & Signed URLs', 'Sensitive IDs encrypted with AES-256-GCM + keyed HMAC-SHA256. Files live in private encrypted storage served strictly via short-lived signed tokens.'],
      ['NAPS / NATS Apprentice Gate', 'Apprentices are blocked at PostgreSQL & API level from Joining or receiving an AMD-SITE-YYYY-XXXX code until HR enters their contract number.'],
      ['Idempotent Run & Recon', 'Unique run_id prevents double payroll publishing; Bank Transfer CSV updates rows to Credited, Partly credited, Returned, or Pending.'],
    ],
    dpdpConsentText:
      'I give explicit consent under the DPDP Act 2023 to CrewPay (AamDhanE) to collect, verify, and store my masked KYC documents and wage records for onboarding and statutory payroll (EPF/ESIC/PT).',
    sendOtp: 'Send SMS OTP',
    verifyOtp: 'Verify OTP & Login',
    pinLoginTab: '4-Digit PIN Login',
    otpLoginTab: 'Mobile SMS OTP',
    part1Title: 'Part-I: Worker Personal, Site & Bank Details',
    part2Title: 'Part-II: Mandatory Document Uploads (JPEG/PNG, 20–100 KB)',
    part3Title: 'Part-III: Monthly Payslips & PF Slips (PDF)',
    submitApplication: 'Submit Application to Supervisor',
    savePart1: 'Save Part-I Profile',
  },
  hi: {
    brandTitle: 'CREWPAY | क्रू-पे',
    brandSub: 'AamDhanE कार्यबल एवं वैधानिक वेतन पोर्टल',
    langToggle: 'English',
    logout: 'लॉगआउट',
    backHome: '← मुख्य पोर्टल पर वापस जाएं',
    navOverview: 'परिचय',
    navOnboarding: 'ऑनबोर्डिंग',
    navPortals: 'लॉगिन पोर्टल',
    navCompliance: 'अनुपालन',
    navWorker: 'श्रमिक',
    navSupervisor: 'सुपरवाइज़र',
    navHr: 'HR एडमिन',
    workerCtaShort: 'श्रमिक लॉगिन',
    heroEyebrowPrefix: 'यह है',
    heroEyebrowScript: 'आपका',
    heroHeadlineTop: 'CREWPAY',
    heroHeadlineBottom: 'AAMDHANE',
    heroSubtitle:
      'भारत की कार्य साइटों के लिए पारदर्शी, DPDP-अनुपालन श्रमिक ऑनबोर्डिंग, आधार-मास्क्ड KYC सत्यापन और वैधानिक वेतन प्रणाली।',
    heroSelectors: [
      {
        title: 'श्रमिक OTP एवं DPDP सहमति',
        detail:
          'श्रमिक Firebase SMS OTP से मोबाइल सत्यापित करते हैं, DPDP अधिनियम 2023 सहमति दर्ज करते हैं और 4-अंकीय PIN सेट कर सकते हैं।',
        ctaLabel: 'श्रमिक लॉगिन खोलें',
        ctaTo: '/login/worker',
      },
      {
        title: 'डिवाइस पर आधार मास्किंग एवं KYC',
        detail:
          'अपलोड से पहले कैनवास पहले 8 अंक व QR कोड को काला करता है और फाइल को 20–100 KB में कंप्रेस करता है।',
        ctaLabel: 'KYC अपलोड करें',
        ctaTo: '/login/worker',
      },
      {
        title: 'साइट सुपरवाइज़र जांच एवं जॉइनिंग',
        detail:
          'सुपरवाइज़र मूल दस्तावेज़ जांचते हैं (अधिकतम 2 सेंड-बैक) और Joined दर्ज कर AMD-SITE-YYYY-XXXX कोड बनाते हैं।',
        ctaLabel: 'सुपरवाइज़र लॉगिन खोलें',
        ctaTo: '/login/supervisor',
      },
      {
        title: 'वैधानिक पेरोल एवं PDF स्लिप',
        detail:
          'HR Salary_Sheet.csv (EPF ₹25k/₹15k, ESIC, PT, न्यूनतम मजदूरी) सत्यापित कर पेरोल प्रकाशित और बैंक मिलान करता है।',
        ctaLabel: 'HR एडमिन लॉगिन खोलें',
        ctaTo: '/login/hr',
      },
    ],
    overlapLeftKicker: 'साइट पर (IN THE FIELD)',
    overlapLeftDesc:
      'सामान्य एंड्रॉइड फोन और धीमे नेटवर्क के लिए निर्मित: हिंदी/अंग्रेज़ी UI, 20–100 KB कंप्रेस्ड अपलोड और लाइव स्थिति।',
    overlapLeftCta: 'श्रमिक पोर्टल खोलें',
    overlapRightKicker: 'वेतन प्रबंधन (ON PAYROLL)',
    overlapRightDesc:
      'तिथि-आधारित EPF, ESIC, PT और न्यूनतम मजदूरी जांच, अपरिवर्तनीय पेरोल लेजर, बैंक UTR मिलान और PDFKit स्लिप।',
    overlapRightCta: 'HR पेरोल पोर्टल खोलें',
    missionKicker: 'हमारा लक्ष्य (GETTING IT DONE)',
    missionStatement:
      'CREWPAY में हम हर दिन कार्यबल वेतन को सरल और सुरक्षित बना रहे हैं — DPDP-प्रथम KYC, सुरक्षित आधार मास्किंग और सटीक वैधानिक गणना के साथ।',
    missionCta: 'श्रमिक ऑनबोर्डिंग शुरू करें',
    editorialLeftTitle: 'श्रमिक और साइट सुपरवाइज़र',
    editorialLeftBody:
      'श्रमिक कुछ ही मिनटों में भाग-I प्रोफाइल और भाग-II मास्क्ड KYC अपलोड पूरा करते हैं। सुपरवाइज़र अपनी साइट पर मूल दस्तावेज़ जांचकर जॉइनिंग दर्ज करते हैं।',
    editorialRightTitle: 'HR सत्यापन और पेरोल इंजन',
    editorialRightBody:
      'HR अल्पकालिक साइन लिंक से दस्तावेज़ सत्यापित करता है, NAPS/NATS कॉन्ट्रैक्ट नंबर जोड़ता है, Salary_Sheet.csv जांचता है और भुगतान का मिलान करता है।',
    workerCardTitle: '1. श्रमिक लॉगिन (Worker Login)',
    workerCardDesc: 'मोबाइल OTP या 4-अंकीय PIN से भाग-I प्रोफाइल, भाग-II दस्तावेज़ और सैलरी स्लिप देखें।',
    workerCardBtn: 'श्रमिक लॉगिन खोलें',
    supervisorCardTitle: '2. साइट सुपरवाइज़र लॉगिन (Supervisor)',
    supervisorCardDesc: 'निर्धारित साइट के श्रमिकों की मूल दस्तावेज़ जांच और जॉइनिंग दर्ज करें।',
    supervisorCardBtn: 'सुपरवाइज़र लॉगिन खोलें',
    hrCardTitle: '3. HR एवं पेरोल एडमिन लॉगिन (HR Admin)',
    hrCardDesc: 'दस्तावेज़ सत्यापन, NAPS/NATS कॉन्ट्रैक्ट नंबर, सैलरी शीट सत्यापन और बैंक मिलान।',
    hrCardBtn: 'HR लॉगिन खोलें',
    statsKicker: 'मुख्य आंकड़े',
    stats: [
      { value: '6,000+', label: 'मासिक सक्रिय श्रमिक आधार (12,000/माह स्केल के लिए अनुक्रमित)' },
      { value: '₹25,000', label: '17 सितं 2026 से EPF वेतन सीमा (पूर्व ₹15,000 नियम सुरक्षित)' },
      { value: '20–100 KB', label: 'कंप्रेस्ड JPEG/PNG सीमा और डिवाइस पर आधार 8-अंक व QR मास्किंग' },
      { value: '100%', label: 'प्रकाशित पेरोल पर अपरिवर्तनीय ऑडिट लॉग और लॉक किए गए आंकड़े' },
    ],
    impactLead:
      'PostgreSQL 16, Node.js/Express, React + Vite, PDFKit और Firebase Phone Auth पर निर्मित — शून्य मॉक डेटा और सख्त RBAC सुरक्षा।',
    complianceRows: [
      ['आधार और DPDP सुरक्षा', 'अपलोड से पहले डिवाइस पर पहले 8 अंक व QR काला किया जाता है; सर्वर 5+ अंक, Verhoeff 12-अंक या QR मिलने पर अस्वीकार करता है।'],
      ['AES-256-GCM व साइन लिंक', 'संवेदनशील IDs AES-256-GCM + HMAC-SHA256 से एन्क्रिप्टेड हैं। दस्तावेज़ केवल अल्पकालिक साइन लिंक से देखे जाते हैं।'],
      ['NAPS / NATS प्रशिक्षु गेट', 'HR द्वारा सरकारी कॉन्ट्रैक्ट नंबर दर्ज किए बिना प्रशिक्षु की जॉइनिंग और AMD-SITE-YYYY-XXXX कोड जनरेशन अवरुद्ध रहता है।'],
      ['यूनिक रन व बैंक मिलान', 'यूनिक run_id दोहरे प्रकाशन को रोकता है; बैंक CSV से Credited, Partly credited, Returned या Pending अपडेट होता है।'],
    ],
    dpdpConsentText:
      'मैं DPDP अधिनियम 2023 के अंतर्गत CrewPay (AamDhanE) को ऑनबोर्डिंग और वैधानिक वेतन (EPF/ESIC/PT) के लिए अपने मास्क्ड KYC दस्तावेज़ और विवरण संग्रहीत व सत्यापित करने की स्पष्ट सहमति देता/देती हूँ।',
    sendOtp: 'SMS OTP भेजें',
    verifyOtp: 'OTP सत्यापित करें और लॉगिन करें',
    pinLoginTab: '4-अंकीय PIN लॉगिन',
    otpLoginTab: 'मोबाइल SMS OTP',
    part1Title: 'भाग-I: व्यक्तिगत, साइट और बैंक विवरण',
    part2Title: 'भाग-II: अनिवार्य दस्तावेज़ अपलोड (JPEG/PNG, 20–100 KB)',
    part3Title: 'भाग-III: मासिक सैलरी और PF स्लिप (PDF)',
    submitApplication: 'सुपरवाइज़र जांच के लिए आवेदन जमा करें',
    savePart1: 'भाग-I विवरण सुरक्षित करें',
  },
};
