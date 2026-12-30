// Enabled for new recruitment events unless explicitly disabled.
// The test runtime does not start a mail worker or contact the provider.
export const autoQueueRecruitmentEmail=()=>process.env.RECRUITMENT_AUTO_EMAIL_ENABLED?.trim().toLowerCase()!=='false';
