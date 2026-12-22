import swaggerUi from 'swagger-ui-express';
import { Application } from 'express';
import { env } from '../config/env';

export const swaggerDocument = {
  openapi: '3.0.0',
  info: {
    title: 'GTSInfo Enterprise REST API',
    version: '1.2.0',
    description: `
**GTSInfo Technologies Private Limited — Enterprise Platform REST API Documentation**

This interactive API documentation covers all administrative, workforce, and recruitment endpoints per GTS SRS v1.2 specifications.

### 🔐 Authentication
Protected endpoints require a **Bearer JWT Token** in the \`Authorization\` header:
\`\`\`
Authorization: Bearer <your_jwt_token>
\`\`\`
Use the **Authorize** button above to paste your token after logging in via \`/api/v1/admin/auth/login\`.
    `,
    contact: {
      name: 'GTSInfo Engineering Team',
      email: 'hr@gtsinfo.in',
      url: 'https://gtsinfo.in',
    },
  },
  servers: [
    {
      url: `http://localhost:${env.PORT}/api/v1`,
      description: 'Local Development Server',
    },
  ],
  components: {
    securitySchemes: {
      bearerAuth: {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        description: 'Enter your Admin JWT token obtained from /admin/auth/login',
      },
    },
    schemas: {
      LoginRequest: {
        type: 'object',
        required: ['email', 'password'],
        properties: {
          email: {
            type: 'string',
            format: 'email',
            example: 'admin@gtsinfo.in',
          },
          password: {
            type: 'string',
            format: 'password',
            example: 'AdminMaster@2026',
          },
        },
      },
      AdminUser: {
        type: 'object',
        properties: {
          id: { type: 'string', example: 'admin_master_001' },
          name: { type: 'string', example: 'GTS Principal Administrator' },
          email: { type: 'string', format: 'email', example: 'admin@gtsinfo.in' },
          role: { type: 'string', enum: ['SUPER_ADMIN', 'HR_MANAGER', 'RECRUITER'], example: 'SUPER_ADMIN' },
          lastLoginAt: { type: 'string', format: 'date-time' },
        },
      },
      LoginResponse: {
        type: 'object',
        properties: {
          success: { type: 'boolean', example: true },
          message: { type: 'string', example: 'Authentication successful.' },
          data: {
            type: 'object',
            properties: {
              token: { type: 'string', example: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...' },
              user: { $ref: '#/components/schemas/AdminUser' },
            },
          },
        },
      },
      DashboardStats: {
        type: 'object',
        properties: {
          totalAdmins: { type: 'integer', example: 1 },
          activeAdmins: { type: 'integer', example: 1 },
          totalAuditLogs: { type: 'integer', example: 12 },
          recentLoginsCount: { type: 'integer', example: 5 },
        },
      },
      Employee: {
        type: 'object',
        properties: {
          id: { type: 'string', example: 'emp_1795856789' },
          employeeCode: { type: 'string', example: 'GTS-2026-0001' },
          fullName: { type: 'string', example: 'Ananya Deshmukh' },
          email: { type: 'string', example: 'ananya.deshmukh@gtsinfo.in' },
          phone: { type: 'string', example: '+91 98765 43210' },
          department: { type: 'string', example: 'Software Engineering' },
          designation: { type: 'string', example: 'Senior Frontend Engineer' },
          employmentType: { type: 'string', example: 'Full-Time' },
          joiningDate: { type: 'string', example: '2026-02-01' },
          location: { type: 'string', example: 'Bengaluru Corporate Office' },
          status: { type: 'string', example: 'ACTIVE' },
          idCardStatus: { type: 'string', example: 'GENERATED' },
          verificationToken: { type: 'string', example: 'a7f8e9d2c4b10567e8910f1a2b3c4d5e' },
        },
      },
      CreateEmployeeRequest: {
        type: 'object',
        required: ['fullName', 'email', 'department', 'designation', 'joiningDate'],
        properties: {
          fullName: { type: 'string', example: 'Ananya Deshmukh' },
          email: { type: 'string', example: 'ananya.deshmukh@gtsinfo.in' },
          phone: { type: 'string', example: '+91 98765 43210' },
          department: { type: 'string', example: 'Software Engineering' },
          designation: { type: 'string', example: 'Senior Frontend Engineer' },
          employmentType: { type: 'string', enum: ['Full-Time', 'Part-Time', 'Contract', 'Intern'], example: 'Full-Time' },
          joiningDate: { type: 'string', format: 'date', example: '2026-02-01' },
          location: { type: 'string', example: 'Bengaluru Corporate Office' },
        },
      },
      ActivityLogItem: {
        type: 'object',
        properties: {
          id: { type: 'string', example: 'act_001' },
          action: { type: 'string', example: 'ADMIN_LOGIN_SUCCESS' },
          actorName: { type: 'string', example: 'GTS Principal Administrator' },
          actorRole: { type: 'string', example: 'SUPER_ADMIN' },
          targetType: { type: 'string', example: 'ADMIN_USER' },
          targetId: { type: 'string', example: 'admin_master_001' },
          targetTitle: { type: 'string', example: 'admin@gtsinfo.in' },
          timestamp: { type: 'string', format: 'date-time' },
          details: { type: 'string', example: 'Successful administrator authentication' },
        },
      },
      ErrorResponse: {
        type: 'object',
        properties: {
          success: { type: 'boolean', example: false },
          message: { type: 'string', example: 'Error message description' },
        },
      },
    },
  },
  paths: {
    '/health': {
      get: {
        tags: ['System Health'],
        summary: 'Server Health Check',
        description: 'Returns operational status, timestamp, and service information.',
        responses: {
          200: {
            description: 'API service is operational and healthy',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    status: { type: 'string', example: 'healthy' },
                    timestamp: { type: 'string', format: 'date-time' },
                    service: { type: 'string', example: 'GTS Enterprise Platform Backend API' },
                    version: { type: 'string', example: '1.0.0' },
                  },
                },
              },
            },
          },
        },
      },
    },
    '/admin/auth/login': {
      post: {
        tags: ['Admin Authentication'],
        summary: 'Administrator Login',
        description: 'Authenticates administrator via email and password. Returns signed JWT token on success.',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/LoginRequest' },
            },
          },
        },
        responses: {
          200: {
            description: 'Authentication successful',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/LoginResponse' },
              },
            },
          },
          400: {
            description: 'Missing email or password',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/ErrorResponse' },
              },
            },
          },
          401: {
            description: 'Invalid credentials or unauthorized account',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/ErrorResponse' },
              },
            },
          },
        },
      },
    },
    '/admin/auth/me': {
      get: {
        tags: ['Admin Authentication'],
        summary: 'Get Current Authenticated Admin Profile',
        description: 'Returns profile details of the currently authenticated administrator session.',
        security: [{ bearerAuth: [] }],
        responses: {
          200: {
            description: 'Profile retrieved successfully',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    success: { type: 'boolean', example: true },
                    data: { $ref: '#/components/schemas/AdminUser' },
                  },
                },
              },
            },
          },
          401: {
            description: 'Missing, expired, or invalid Bearer token',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/ErrorResponse' },
              },
            },
          },
        },
      },
    },
    '/admin/auth/profile': {
      put: {
        tags: ['Admin Authentication'],
        summary: 'Update Administrator Profile',
        description: 'Updates display name in admin_users table for the current session.',
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['name'],
                properties: {
                  name: { type: 'string', example: 'GTS Lead Administrator' },
                },
              },
            },
          },
        },
        responses: {
          200: {
            description: 'Profile updated successfully',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    success: { type: 'boolean', example: true },
                    message: { type: 'string', example: 'Profile updated.' },
                    data: { $ref: '#/components/schemas/AdminUser' },
                  },
                },
              },
            },
          },
          401: { description: 'Unauthorized' },
        },
      },
    },
    '/admin/auth/change-password': {
      post: {
        tags: ['Admin Authentication'],
        summary: 'Change Master Password',
        description: 'Updates the bcrypt hashed password in the admin_users table.',
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['currentPassword', 'newPassword'],
                properties: {
                  currentPassword: { type: 'string', format: 'password', example: 'AdminMaster@2026' },
                  newPassword: { type: 'string', format: 'password', example: 'NewSecurePass@2026' },
                },
              },
            },
          },
        },
        responses: {
          200: {
            description: 'Password successfully updated',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    success: { type: 'boolean', example: true },
                    message: { type: 'string', example: 'Password updated successfully.' },
                  },
                },
              },
            },
          },
          400: { description: 'Invalid password format or current password incorrect' },
          401: { description: 'Unauthorized' },
        },
      },
    },
    '/admin/auth/logout': {
      post: {
        tags: ['Admin Authentication'],
        summary: 'Administrator Sign Out',
        description: 'Invalidates session client-side and writes an audit log to audit_logs table.',
        security: [{ bearerAuth: [] }],
        responses: {
          200: {
            description: 'Signed out successfully',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    success: { type: 'boolean', example: true },
                    message: { type: 'string', example: 'Signed out successfully.' },
                  },
                },
              },
            },
          },
        },
      },
    },
    '/admin/dashboard/stats': {
      get: {
        tags: ['Admin Dashboard & Analytics'],
        summary: 'Get Recruitment & Workforce Dashboard Metrics',
        description: 'Returns real-time aggregated metrics per SRS §10.1 (total applicants, open jobs, offers, and workforce count).',
        security: [{ bearerAuth: [] }],
        responses: {
          200: {
            description: 'Metrics retrieved successfully',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    success: { type: 'boolean', example: true },
                    data: { $ref: '#/components/schemas/DashboardStats' },
                  },
                },
              },
            },
          },
          401: { description: 'Unauthorized' },
        },
      },
    },
    '/admin/dashboard/recent-activity': {
      get: {
        tags: ['Admin Dashboard & Analytics'],
        summary: 'Get Recent Audit Logs Feed',
        description: 'Returns recent activity events from audit_logs table sorted by timestamp descending.',
        security: [{ bearerAuth: [] }],
        parameters: [
          {
            name: 'limit',
            in: 'query',
            description: 'Number of recent activity entries to return (default: 15)',
            required: false,
            schema: { type: 'integer', default: 15 },
          },
        ],
        responses: {
          200: {
            description: 'Activity logs retrieved successfully',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    success: { type: 'boolean', example: true },
                    data: {
                      type: 'array',
                      items: { $ref: '#/components/schemas/ActivityLogItem' },
                    },
                  },
                },
              },
            },
          },
          401: { description: 'Unauthorized' },
        },
      },
    },
    '/admin/employees': {
      get: {
        tags: ['Employee Management'],
        summary: 'List Employees with Filtering & Search',
        description: 'Returns paginated employee directory with search and multi-facet department/status filters.',
        security: [{ bearerAuth: [] }],
        parameters: [
          { name: 'search', in: 'query', description: 'Search name, email or employee ID', schema: { type: 'string' } },
          { name: 'department', in: 'query', description: 'Filter by department', schema: { type: 'string' } },
          { name: 'status', in: 'query', description: 'Filter by employment status (ACTIVE, PENDING, SUSPENDED, EXITED)', schema: { type: 'string' } },
          { name: 'idCardStatus', in: 'query', description: 'Filter by card status (GENERATED, NOT_GENERATED)', schema: { type: 'string' } },
          { name: 'page', in: 'query', schema: { type: 'integer', default: 1 } },
          { name: 'limit', in: 'query', schema: { type: 'integer', default: 10 } },
        ],
        responses: {
          200: {
            description: 'Paginated employee list',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    success: { type: 'boolean', example: true },
                    data: {
                      type: 'object',
                      properties: {
                        employees: { type: 'array', items: { $ref: '#/components/schemas/Employee' } },
                        pagination: {
                          type: 'object',
                          properties: {
                            page: { type: 'integer' },
                            limit: { type: 'integer' },
                            total: { type: 'integer' },
                            totalPages: { type: 'integer' },
                          },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
          401: { description: 'Unauthorized' },
        },
      },
    },
    '/admin/employees/departments': {
      get: {
        tags: ['Employee Management'],
        summary: 'Get All Departments for Directory Filter',
        description: 'Returns list of company departments for directory filtering and dropdowns.',
        security: [{ bearerAuth: [] }],
        responses: {
          200: {
            description: 'List of departments',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    success: { type: 'boolean', example: true },
                    data: {
                      type: 'array',
                      items: {
                        type: 'object',
                        properties: {
                          id: { type: 'string' },
                          name: { type: 'string' },
                          code: { type: 'string' },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
    '/admin/employees/{id}/approve': {
      post: {
        tags: ['Employee Management'],
        summary: 'Approve Employee & Generate ID Card',
        description: 'Single-click action: Approves pending employee, allocates permanent GTS-2026-XXXX ID code, and generates double-sided pass with active QR verification token.',
        security: [{ bearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          200: { description: 'Employee approved and ID card generated successfully' },
        },
      },
    },
    '/admin/employees/{id}/send-email': {
      post: {
        tags: ['Employee Management'],
        summary: 'Send / Resend Official Digital ID Pass Email',
        description: 'Dispatches or resends the official branded Welcome & Digital Pass email with QR link to the employee.',
        security: [{ bearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          200: { description: 'Email dispatched successfully' },
          400: { description: 'Employee has not been approved or card not generated' },
        },
      },
    },
    '/onboarding/submit': {
      post: {
        tags: ['Employee Self-Service'],
        summary: 'Submit Self-Service Registration Form',
        description: 'Allows employees/new hires to submit personal details, blood group, emergency contact, and photo directly.',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/CreateEmployeeRequest' },
            },
          },
        },
        responses: {
          201: { description: 'Onboarding details submitted successfully' },
          400: { description: 'Validation error or email collision' },
        },
      },
    },
    '/verify/card/{token}': {
      get: {
        tags: ['Public QR Verification'],
        summary: 'Verify Scanned Badge Online',
        description: 'Public endpoint scanned via smartphone camera to verify authentic badge credentials.',
        parameters: [{ name: 'token', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          200: { description: 'Public credential verification result' },
        },
      },
    },
  },
};

export function setupSwaggerDocs(app: Application): void {
  // Mount Swagger UI on /api-docs and /api/v1/docs
  app.use('/api-docs', swaggerUi.serve, swaggerUi.setup(swaggerDocument));
  app.use('/api/v1/docs', swaggerUi.serve, swaggerUi.setup(swaggerDocument));

  // Serve raw JSON OpenAPI specification
  app.get('/api-docs.json', (_req, res) => {
    res.setHeader('Content-Type', 'application/json');
    res.send(swaggerDocument);
  });
}
