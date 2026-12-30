import {getDatabasePool} from '../../database/connection';
import {initialCompany,initialServices} from './site.seed';
export const siteSchema=`
CREATE TABLE IF NOT EXISTS site_company (
 id smallint PRIMARY KEY CHECK(id=1), data jsonb NOT NULL, version integer NOT NULL DEFAULT 1 CHECK(version>0), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS site_services (
 id varchar(100) PRIMARY KEY, slug varchar(100) NOT NULL UNIQUE, data jsonb NOT NULL,
 status text NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','published','archived')),
 display_order integer NOT NULL DEFAULT 100 CHECK(display_order BETWEEN 1 AND 100000),
 version integer NOT NULL DEFAULT 1 CHECK(version>0), image bytea, image_mime text CHECK(image_mime IN ('image/jpeg','image/png')),
 created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS site_services_status_order_idx ON site_services(status,display_order,id);
CREATE TABLE IF NOT EXISTS contact_enquiries (
 id varchar(64) PRIMARY KEY, enquiry_number varchar(32) UNIQUE NOT NULL, name varchar(120) NOT NULL, email varchar(254) NOT NULL, phone varchar(24),
 subject varchar(200) NOT NULL, message text NOT NULL,
 status varchar(32) NOT NULL DEFAULT 'NEW' CHECK(status IN ('NEW','IN_PROGRESS','RESOLVED','CLOSED')),
 resolved_by varchar(64) REFERENCES admin_users(id) ON DELETE SET NULL, resolution_notes text,
 created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(), version integer NOT NULL DEFAULT 1
);
ALTER TABLE contact_enquiries ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 1;
DO $$ BEGIN
 IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='contact_enquiries' AND column_name='email' AND character_maximum_length<254) THEN
  ALTER TABLE contact_enquiries ALTER COLUMN email TYPE varchar(254);
 END IF;
END $$;
CREATE INDEX IF NOT EXISTS contact_enquiries_status_created_idx ON contact_enquiries(status,created_at DESC,id);
CREATE TABLE IF NOT EXISTS contact_enquiry_history (
 id uuid PRIMARY KEY, enquiry_id varchar(64) NOT NULL REFERENCES contact_enquiries(id) ON DELETE RESTRICT,
 old_status text NOT NULL,new_status text NOT NULL, remarks varchar(1000) NOT NULL DEFAULT '',
 actor_id varchar(64) REFERENCES admin_users(id) ON DELETE SET NULL,actor_name varchar(150) NOT NULL,created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS contact_enquiry_history_idx ON contact_enquiry_history(enquiry_id,created_at DESC,id);
CREATE TABLE IF NOT EXISTS contact_rate_limits (rate_key varchar(64) PRIMARY KEY,bucket bigint NOT NULL,hits integer NOT NULL CHECK(hits>=0));
`;
export async function seedSite(db:{query:(sql:string,args?:any[])=>Promise<any>}){
 await db.query('INSERT INTO site_company(id,data) VALUES(1,$1::jsonb) ON CONFLICT(id) DO NOTHING',[JSON.stringify(initialCompany)]);
 for(const service of initialServices) {
  const {id,slug,status,displayOrder,...fields}=service;
  await db.query('INSERT INTO site_services(id,slug,data,status,display_order) VALUES($1,$2,$3::jsonb,$4,$5) ON CONFLICT(id) DO NOTHING',[id,slug,JSON.stringify(fields),status,displayOrder]);
 }
}
export async function initSiteTables(){const db=getDatabasePool();await db.query(siteSchema);await seedSite(db);}
