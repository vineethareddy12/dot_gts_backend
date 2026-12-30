// Preserve the existing public catalog and verified company details as initial data.
export const initialCompany = {
  "name": "GTSInfo",
  "shortName": "GTS",
  "industry": "Software Services & Technology",
  "tagline": "Engineering the Future. Together.",
  "email": "hr@gtsinfo.in",
  "address": {
    "title": "Corporate Headquarters",
    "line1": "2nd Floor, 7, 1st Main Road",
    "line2": "Mahalakshmipuram Layout, Mahalakshmi Layout",
    "city": "Bengaluru",
    "state": "Karnataka",
    "pincode": "560086",
    "country": "India",
    "full": "2nd Floor, 7, 1st Main Road, Mahalakshmipuram Layout, Mahalakshmi Layout, Bengaluru, Karnataka 560086, India",
    "mapsUrl": "https://www.google.com/maps?q=13.0079767,77.5426662"
  },
  "secondaryAddress": {
    "title": "Whitefield Technology Center",
    "line1": "3rd Floor, Crescent 4, Prestige Shantiniketan",
    "line2": "ITPL Main Road, Whitefield",
    "city": "Bengaluru",
    "state": "Karnataka",
    "pincode": "560048",
    "country": "India",
    "full": "3rd Floor, Crescent 4, Prestige Shantiniketan, ITPL Main Road, Whitefield, Bengaluru, Karnataka 560048, India",
    "mapsUrl": "https://www.google.com/maps/search/?api=1&query=Prestige+Shantiniketan+ITPL+Main+Road+Bengaluru"
  },
  "mapsUrl": "https://www.google.com/maps?q=13.0079767,77.5426662",
  "mission": "To deliver reliable, scalable, and forward-looking software engineering solutions that empower modern enterprises in their digital journey.",
  "vision": "To be a recognized technology partner known for engineering excellence, integrity, and sustainable digital solutions.",
  "coreValues": [
    {
      "title": "Engineering Excellence",
      "description": "Delivering resilient, maintainable, and high-performance software architectures crafted with precision."
    },
    {
      "title": "Integrity & Transparency",
      "description": "Upholding complete openness, data privacy, and ethical standards across all client and employee engagements."
    },
    {
      "title": "Collaborative Innovation",
      "description": "Fostering teamwork and creative problem-solving to address complex technological and business challenges."
    },
    {
      "title": "Client-Centric Agility",
      "description": "Adapting swiftly to evolving industry standards and business requirements with rigorous quality assurance."
    }
  ],
  "overviewTitle": "Rooted in Engineering Rigor and Technological Discipline.",
  "overviewParagraphs": [
    "Established in Bengaluru, India's premier technology capital, GTSInfo is a specialized software services company focused on solving core enterprise engineering challenges.",
    "Our multidisciplinary engineers collaborate across modern software architecture, scalable API layers, distributed databases, and automated testing to ensure business software remains stable, scalable, and secure."
  ]
};
export const initialServices = [
  {
    "id": "enterprise-application-development",
    "slug": "enterprise-application-development",
    "title": "Enterprise Application Development",
    "category": "Software Engineering",
    "iconName": "Code2",
    "shortDescription": "Custom end-to-end software solutions engineered for scalability, security, and enterprise integration.",
    "fullDescription": "GTSInfo builds scalable, mission-critical enterprise systems designed to streamline business workflows, modernize legacy operations, and support high-volume transaction processing with robust architectural patterns.",
    "capabilities": [
      "Full-stack web applications",
      "Microservices & Event-Driven Architecture",
      "Legacy system modernization",
      "Secure API Design & System Integration",
      "Enterprise Database Design & Performance Tuning"
    ],
    "technologies": [
      "React.js",
      "Node.js",
      "PostgreSQL",
      "TypeScript",
      "REST/GraphQL"
    ],
    "status": "published",
    "displayOrder": 1,
    "isPlaceholderNotice": "Notice: Standard development placeholder. Final service catalog details to be approved by GTSInfo management."
  },
  {
    "id": "cloud-infrastructure-devops",
    "slug": "cloud-infrastructure-devops",
    "title": "Cloud & Infrastructure Solutions",
    "category": "Cloud Engineering",
    "iconName": "Cloud",
    "shortDescription": "Secure cloud architectures, CI/CD pipeline automation, and resilient infrastructure management.",
    "fullDescription": "We assist organizations in architecting resilient cloud environments, automating build and deployment workflows, and ensuring maximum uptime through modern infrastructure management best practices.",
    "capabilities": [
      "Cloud Architecture & Migration Planning",
      "CI/CD pipeline automation",
      "Containerization & Orchestration",
      "Infrastructure Monitoring & Reliability Engineering",
      "Cloud Cost Optimization & Security Compliance"
    ],
    "technologies": [
      "Docker",
      "Kubernetes",
      "AWS / Azure",
      "Terraform",
      "GitHub Actions"
    ],
    "status": "published",
    "displayOrder": 2,
    "isPlaceholderNotice": "Notice: Standard development placeholder. Final service catalog details to be approved by GTSInfo management."
  },
  {
    "id": "data-engineering-analytics",
    "slug": "data-engineering-analytics",
    "title": "Data Engineering & Analytics",
    "category": "Data & Insights",
    "iconName": "Database",
    "shortDescription": "Robust data pipelines, centralized warehousing, and actionable business intelligence capabilities.",
    "fullDescription": "Transform operational data into structured, actionable insights. We design data ingestion pipelines, warehouse models, and real-time visualization dashboards tailored to business analytics needs.",
    "capabilities": [
      "Data Pipeline & ETL Workflow Engineering",
      "Relational & Dimensional Data Modeling",
      "Business intelligence and reporting",
      "Data Governance & Quality Assurance",
      "Secure Analytics Storage & Access Control"
    ],
    "technologies": [
      "PostgreSQL",
      "Python",
      "Apache Spark",
      "Airflow",
      "Metabase / PowerBI"
    ],
    "status": "published",
    "displayOrder": 3,
    "isPlaceholderNotice": "Notice: Standard development placeholder. Final service catalog details to be approved by GTSInfo management."
  },
  {
    "id": "quality-engineering-assurance",
    "slug": "quality-engineering-assurance",
    "title": "Quality Engineering & Testing",
    "category": "Quality Assurance",
    "iconName": "ShieldCheck",
    "shortDescription": "Comprehensive test automation, functional validation, and performance benchmarking for reliable software.",
    "fullDescription": "Ensuring software reliability and compliance through structured test automation frameworks, API validation, regression testing, and rigorous security verification protocols.",
    "capabilities": [
      "Automated End-to-End & Integration Testing",
      "API Testing & Performance Benchmarking",
      "Security & Vulnerability Assessment",
      "Cross-Browser & Cross-Device Verification",
      "Continuous Quality Gate Integration"
    ],
    "technologies": [
      "Playwright",
      "Cypress",
      "Jest",
      "Postman",
      "SonarQube"
    ],
    "status": "published",
    "displayOrder": 4,
    "isPlaceholderNotice": "Notice: Standard development placeholder. Final service catalog details to be approved by GTSInfo management."
  },
  {
    "id": "digital-product-engineering",
    "slug": "digital-product-engineering",
    "title": "Digital Product Engineering",
    "category": "Product Design & UI",
    "iconName": "Layout",
    "shortDescription": "User-centric UI/UX design, rapid prototyping, and responsive frontend systems for high engagement.",
    "fullDescription": "Crafting intuitive digital interfaces that combine aesthetic design systems with modular frontend codebases, ensuring seamless responsiveness across all screen sizes and device types.",
    "capabilities": [
      "Design Systems & Component Libraries",
      "Responsive Web & Mobile-Ready Interfaces",
      "Usability Audits & Interactive Prototyping",
      "Frontend Performance & Core Web Vitals Optimization",
      "WCAG Accessibility Compliance"
    ],
    "technologies": [
      "React.js",
      "Tailwind CSS",
      "Figma",
      "HTML5/CSS3",
      "Vite"
    ],
    "status": "published",
    "displayOrder": 5,
    "isPlaceholderNotice": "Notice: Standard development placeholder. Final service catalog details to be approved by GTSInfo management."
  },
  {
    "id": "it-consulting-architecture",
    "slug": "it-consulting-architecture",
    "title": "IT Advisory & Architecture Strategy",
    "category": "Advisory & Strategy",
    "iconName": "Compass",
    "shortDescription": "Strategic technology roadmapping, system architecture audits, and digital transformation consulting.",
    "fullDescription": "Guiding businesses through technology choices, architecture assessments, and execution roadmaps that align modern software practices with strategic commercial objectives.",
    "capabilities": [
      "Technology Stack Evaluation & Roadmapping",
      "System Architecture & Scalability Audits",
      "Security & Data Protection Compliance Advisory",
      "Vendor & Technical Due Diligence",
      "DevOps Culture & Engineering Best Practices"
    ],
    "technologies": [
      "Enterprise Architecture",
      "Security Standards",
      "Cloud Frameworks"
    ],
    "status": "published",
    "displayOrder": 6,
    "isPlaceholderNotice": "Notice: Standard development placeholder. Final service catalog details to be approved by GTSInfo management."
  }
];
