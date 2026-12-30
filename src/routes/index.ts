import {publicSiteRoutes,adminContentRoutes,adminEnquiryRoutes} from '../modules/site/site.routes';
// ============================================================
// Backend Master Router – aggregates all module routers
// Mounted at: /api/v1
// ============================================================

import { Router } from 'express';

// Admin Portal Modules
import adminAuthRoutes from '../modules/admin/auth/admin.auth.routes';
import adminDashboardRoutes from '../modules/admin/dashboard/admin.dashboard.routes';
import adminEmployeeRoutes from '../modules/admin/employees/admin.employees.routes';
import adminJobsRoutes from '../modules/admin/jobs/admin.jobs.routes';
import { adminEmployeeController } from '../modules/admin/employees/admin.employees.controller';
// import adminApplicationRoutes from '../modules/admin/applications/admin.applications.routes';
// import adminInterviewRoutes from '../modules/admin/interviews/admin.interviews.routes';
// import adminOfferRoutes from '../modules/admin/offers/admin.offers.routes';
// import adminEnquiryRoutes from '../modules/admin/enquiries/admin.enquiries.routes';

// Applicant Portal Modules
import applicantAuthRoutes from '../modules/applicant/auth/applicant.auth.routes';
import { adminRecruitmentRoutes, applicantRecruitmentRoutes, adminApplicantDirectoryRoutes } from '../modules/recruitment/recruitment.routes';
// import applicantApplicationRoutes from '../modules/applicant/applications/applicant.applications.routes';

// Public Website Modules (Future Phase)
import publicJobRoutes from '../modules/public/jobs/public.jobs.routes';
// import publicContactRoutes from '../modules/public/contact/public.contact.routes';

const router = Router();

// ─── Health Check ─────────────────────────────────────────────
router.get('/health', (_req, res) => {
  res.status(200).json({
    status: 'healthy',
    timestamp: new Date().toISOString(),
    service: 'GTS Enterprise Platform Backend API',
    version: '1.0.0',
  });
});

// ─── Admin Portal ──────────────────────────────────────────────
router.use('/admin/auth', adminAuthRoutes);
router.use('/admin/dashboard', adminDashboardRoutes);
router.use('/admin/employees', adminEmployeeRoutes);
router.use('/admin/jobs', adminJobsRoutes);
router.use('/admin/applications', adminRecruitmentRoutes);
router.use('/admin/applicants', adminApplicantDirectoryRoutes);
router.use('/admin/content',adminContentRoutes);
router.use('/admin/enquiries',adminEnquiryRoutes);

// ─── Public Verification & Self-Service Onboarding ───────────
router.get('/verify/card/:token', adminEmployeeController.verifyCard);
router.get('/public/departments', adminEmployeeController.departments);
router.post('/onboarding/submit', adminEmployeeController.submitSelfService);

// ─── Applicant Portal ──────────────────────────────────────────
router.use('/applicant/auth', applicantAuthRoutes);
router.use('/applicant', applicantRecruitmentRoutes);

// ─── Public Website ────────────────────────────────────────────
router.use('/public/jobs', publicJobRoutes);
router.use('/public',publicSiteRoutes);

export default router;
