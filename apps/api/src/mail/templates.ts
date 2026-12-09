export type MailKind = 'verify_email' | 'reset_password';

type Template = { subject: string; body: (link: string) => string };

// Karakalpak (kaa) texts are not written yet; kaa users get the Uzbek text until they are.
const templates: Record<'uz' | 'ru' | 'en', Record<MailKind, Template>> = {
  uz: {
    verify_email: {
      subject: "SurveyLab: emailingizni tasdiqlang",
      body: (l) => `Salom!\n\nSurveyLab akkauntingizni faollashtirish uchun havolani oching (24 soat amal qiladi):\n${l}\n\nAgar siz ro'yxatdan o'tmagan bo'lsangiz, bu xatni e'tiborsiz qoldiring.`,
    },
    reset_password: {
      subject: 'SurveyLab: parolni tiklash',
      body: (l) => `Parolingizni tiklash uchun havolani oching (1 soat amal qiladi):\n${l}\n\nAgar siz so'ramagan bo'lsangiz, bu xatni e'tiborsiz qoldiring.`,
    },
  },
  ru: {
    verify_email: {
      subject: 'SurveyLab: подтвердите email',
      body: (l) => `Здравствуйте!\n\nЧтобы активировать аккаунт SurveyLab, откройте ссылку (действует 24 часа):\n${l}\n\nЕсли вы не регистрировались, просто проигнорируйте это письмо.`,
    },
    reset_password: {
      subject: 'SurveyLab: сброс пароля',
      body: (l) => `Чтобы сбросить пароль, откройте ссылку (действует 1 час):\n${l}\n\nЕсли вы этого не запрашивали, проигнорируйте письмо.`,
    },
  },
  en: {
    verify_email: {
      subject: 'SurveyLab: confirm your email',
      body: (l) => `Hello!\n\nOpen this link to activate your SurveyLab account (valid for 24 hours):\n${l}\n\nIf you did not sign up, ignore this email.`,
    },
    reset_password: {
      subject: 'SurveyLab: reset your password',
      body: (l) => `Open this link to reset your password (valid for 1 hour):\n${l}\n\nIf you did not ask for this, ignore this email.`,
    },
  },
};

export function renderMail(kind: MailKind, lang: string, link: string): { subject: string; text: string } {
  const t = (templates as Record<string, Record<MailKind, Template>>)[lang] ?? templates.uz;
  return { subject: t[kind].subject, text: t[kind].body(link) };
}
