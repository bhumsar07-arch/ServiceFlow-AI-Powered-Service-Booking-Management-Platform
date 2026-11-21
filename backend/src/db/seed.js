/**
 * Seeds DEMO data for local development:  npm run db:seed
 *
 * Creates one administrator, one customer and one provider account, plus the
 * service catalogue. All accounts use the password in SEED_DEMO_PASSWORD.
 * Safe to run repeatedly: existing rows are left untouched.
 */
import { eq } from 'drizzle-orm';
import { env } from '../config/env.js';
import { hashPassword } from '../utils/password.js';
import { closeDatabase, db } from './client.js';
import {
  availabilitySlots,
  providerProfiles,
  providerServices,
  serviceCategories,
  services,
  users,
} from './schema/index.js';

const DEMO_USERS = [
  { name: 'Demo Admin', email: 'admin@serviceflow.demo', role: 'ADMIN' },
  { name: 'Demo Customer', email: 'customer@serviceflow.demo', role: 'CUSTOMER' },
  { name: 'Demo Provider', email: 'provider@serviceflow.demo', role: 'PROVIDER' },
];

const CATALOGUE = [
  {
    name: 'AC Repair & Maintenance',
    description: 'Servicing, repair and installation of air conditioners.',
    services: ['AC general service', 'AC gas refill', 'AC installation', 'AC not cooling diagnosis'],
  },
  {
    name: 'Plumbing',
    description: 'Leak repair, fittings and drainage.',
    services: ['Leak repair', 'Tap and fitting installation', 'Drain unblocking', 'Water tank cleaning'],
  },
  {
    name: 'Electrical Repair',
    description: 'Wiring, switches, fans and lighting.',
    services: ['Switch and socket repair', 'Fan installation', 'Wiring inspection', 'Light fixture installation'],
  },
  {
    name: 'Appliance Repair',
    description: 'Repair of household appliances.',
    services: ['Washing machine repair', 'Refrigerator repair', 'Microwave repair'],
  },
  {
    name: 'Computer & Laptop Repair',
    description: 'Hardware and software troubleshooting.',
    services: ['Laptop screen replacement', 'OS installation and cleanup', 'Hardware diagnosis'],
  },
  {
    name: 'Home Maintenance',
    description: 'General upkeep and small jobs around the home.',
    services: ['Furniture assembly', 'Wall painting touch-up', 'Deep cleaning'],
  },
];

/** Approved demo providers, so the customer side has real data to browse. */
const DEMO_PROVIDERS = [
  {
    email: 'provider@serviceflow.demo',
    profile: { businessName: 'CoolAir Services (demo)', city: 'Pune', experienceYears: 8, serviceArea: 'Kothrud, Baner, Aundh', description: 'Demo provider. AC servicing and repair.' },
    listings: [['AC general service', 599, 60], ['AC gas refill', 2499, 90], ['AC not cooling diagnosis', 349, 45]],
  },
  {
    email: 'provider2@serviceflow.demo',
    name: 'Demo Provider Two',
    profile: { businessName: 'QuickFix Plumbing (demo)', city: 'Pune', experienceYears: 4, serviceArea: 'Hadapsar, Kharadi', description: 'Demo provider. Plumbing repairs.' },
    listings: [['Leak repair', 399, 45], ['Drain unblocking', 699, 60], ['AC general service', 549, 60]],
  },
  {
    email: 'provider3@serviceflow.demo',
    name: 'Demo Provider Three',
    profile: { businessName: 'BrightSpark Electricals (demo)', city: 'Mumbai', experienceYears: 12, serviceArea: 'Andheri, Bandra', description: 'Demo provider. Electrical work.' },
    listings: [['Fan installation', 299, 30], ['Wiring inspection', 899, 120]],
  },
];

async function seedProviders() {
  const passwordHash = await hashPassword(process.env.SEED_DEMO_PASSWORD);
  const allServices = await db.select({ id: services.id, name: services.name }).from(services);
  const serviceIdByName = new Map(allServices.map((s) => [s.name, s.id]));
  const counts = { profiles: 0, listings: 0, slots: 0 };

  for (const demo of DEMO_PROVIDERS) {
    if (demo.name) {
      await db
        .insert(users)
        .values({ name: demo.name, email: demo.email, role: 'PROVIDER', passwordHash })
        .onConflictDoNothing({ target: users.email });
    }
    const [owner] = await db.select({ id: users.id }).from(users).where(eq(users.email, demo.email));

    const created = await db
      .insert(providerProfiles)
      .values({ ...demo.profile, userId: owner.id, approvalStatus: 'APPROVED' })
      .onConflictDoNothing({ target: providerProfiles.userId })
      .returning({ id: providerProfiles.id });
    counts.profiles += created.length;
    const [profile] = await db.select({ id: providerProfiles.id }).from(providerProfiles).where(eq(providerProfiles.userId, owner.id));

    const listed = await db
      .insert(providerServices)
      .values(
        demo.listings.map(([name, price, minutes]) => ({
          providerId: profile.id,
          serviceId: serviceIdByName.get(name),
          price: price.toFixed(2),
          estimatedDurationMinutes: minutes,
        })),
      )
      .onConflictDoNothing()
      .returning({ id: providerServices.id });
    counts.listings += listed.length;

    // Two one-hour slots a day for the next five days: 10:00 and 15:00 India time (04:30 and 09:30 UTC).
    const slotValues = [];
    for (let day = 1; day <= 5; day += 1) {
      for (const [hour, minute] of [[4, 30], [9, 30]]) {
        const start = new Date();
        start.setUTCDate(start.getUTCDate() + day);
        start.setUTCHours(hour, minute, 0, 0);
        slotValues.push({ providerId: profile.id, startTime: start, endTime: new Date(start.getTime() + 60 * 60 * 1000) });
      }
    }
    // ON CONFLICT DO NOTHING also covers the no-overlap exclusion constraint, so re-running is safe.
    const opened = await db.insert(availabilitySlots).values(slotValues).onConflictDoNothing().returning({ id: availabilitySlots.id });
    counts.slots += opened.length;
  }
  return counts;
}

async function seed() {
  if (env.isProduction) throw new Error('The demo seed must not be run in production.');

  const password = process.env.SEED_DEMO_PASSWORD;
  if (!password || password.length < 8) {
    throw new Error('Set SEED_DEMO_PASSWORD (at least 8 characters) in backend/.env before seeding.');
  }
  const passwordHash = await hashPassword(password);

  const insertedUsers = await db
    .insert(users)
    .values(DEMO_USERS.map((user) => ({ ...user, passwordHash })))
    .onConflictDoNothing({ target: users.email })
    .returning({ email: users.email });

  let insertedServices = 0;
  for (const category of CATALOGUE) {
    // Upsert so we always get the id back, whether the category is new or already there.
    const [row] = await db
      .insert(serviceCategories)
      .values({ name: category.name, description: category.description })
      .onConflictDoUpdate({ target: serviceCategories.name, set: { description: category.description } })
      .returning({ id: serviceCategories.id });

    const created = await db
      .insert(services)
      .values(category.services.map((name) => ({ categoryId: row.id, name })))
      .onConflictDoNothing({ target: [services.categoryId, services.name] })
      .returning({ id: services.id });
    insertedServices += created.length;
  }

  const { profiles, listings, slots } = await seedProviders();

  console.log(`Demo users created: ${insertedUsers.length} of ${DEMO_USERS.length} (the rest already existed)`);
  console.log(`Categories ensured: ${CATALOGUE.length}; new services created: ${insertedServices}`);
  console.log(`Demo provider profiles created: ${profiles}; service listings: ${listings}; availability slots: ${slots}`);
  console.log('Log in with any of these emails and the password from SEED_DEMO_PASSWORD:');
  for (const user of DEMO_USERS) console.log(`  ${user.role.padEnd(8)} ${user.email}`);
}

try {
  await seed();
} catch (err) {
  console.error(`Seed failed: ${err.message}`);
  process.exitCode = 1;
} finally {
  await closeDatabase();
}
