/**
 * ReliefFlow AI — Firestore Security Rules Test Suite (Phase 2 Draft)
 *
 * NOTE: Could NOT be executed in this container because Java (JDK 11+) is not
 * installed. To run locally against the Firestore Emulator:
 *   1. Install JDK 11+ (e.g., Eclipse Temurin 17 or 21) and confirm `java -version`.
 *   2. Install the test package: `npm install --save-dev @firebase/rules-unit-testing`
 *   3. Run: `firebase emulators:exec --only firestore "npx tsx firestore.rules.test.ts"`
 *
 * Covers: Unauthenticated, Unverified, Responder, Coordinator, Admin,
 * restock separation, two-way `lastDispatchId` atomic dispatch binding,
 * replayed IDs, mismatched totals, disguised restock deductions, and
 * Dirty Dozen adversarial attacks.
 */
import fs from 'fs';
import { fileURLToPath } from 'url';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  deleteDoc,
  doc,
  getDoc,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';

// The "demo-" prefix guarantees the Firebase Emulator treats this as strictly
// local-only and never contacts any real Firebase/GCP project.
const PROJECT_ID = 'demo-reliefflow-rules-test';

function getLocalEmulatorConfig(): { host: string; port: number } {
  const raw = process.env.FIRESTORE_EMULATOR_HOST ?? '127.0.0.1:8080';
  const lastColon = raw.lastIndexOf(':');
  const host = lastColon > -1 ? raw.slice(0, lastColon) : raw;
  const port = lastColon > -1 ? Number(raw.slice(lastColon + 1)) : 8080;

  if (!['127.0.0.1', 'localhost', '::1'].includes(host)) {
    throw new Error(
      `Refusing to run rules tests against non-local host "${host}". Only loopback emulator hosts are allowed.`,
    );
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid FIRESTORE_EMULATOR_HOST port: "${raw}"`);
  }
  return { host, port };
}

async function main() {
  const { host, port } = getLocalEmulatorConfig();
  const rulesPath = fileURLToPath(new URL('./DRAFT_firestore.rules', import.meta.url));
  const testEnv: RulesTestEnvironment = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      host,
      port,
      rules: fs.readFileSync(rulesPath, 'utf8'),
    },
  });
  console.log(`Connected to local Firestore Emulator at ${host}:${port} (${PROJECT_ID})`);

  try {
    // Seed initial roles and data bypassing rules (simulates Option A Console promotion)
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      const t0 = new Date('2026-12-26T00:00:00Z');

      await setDoc(doc(db, 'users', 'admin1'), {
        uid: 'admin1',
        displayName: 'Admin User',
        role: 'admin',
        active: true,
        createdAt: t0,
        updatedAt: t0,
      });
      await setDoc(doc(db, 'users', 'admin1', 'private', 'info'), {
        uid: 'admin1',
        email: 'admin@example.org',
        updatedAt: t0,
      });
      await setDoc(doc(db, 'users', 'coord1'), {
        uid: 'coord1',
        displayName: 'Coord User',
        role: 'coordinator',
        active: true,
        createdAt: t0,
        updatedAt: t0,
      });
      await setDoc(doc(db, 'users', 'resp1'), {
        uid: 'resp1',
        displayName: 'Responder User',
        role: 'responder',
        active: true,
        createdAt: t0,
        updatedAt: t0,
      });
      await setDoc(doc(db, 'users', 'resp1', 'private', 'info'), {
        uid: 'resp1',
        email: 'resp@example.org',
        updatedAt: t0,
      });

      for (const [key, avail, dist, minR] of [
        ['food', 1000, 200, 100],
        ['water', 10000, 1000, 500],
        ['medicine', 100, 20, 10],
        ['rescue', 50, 5, 5],
      ] as const) {
        await setDoc(doc(db, 'inventory', key), {
          resourceKey: key,
          available: avail,
          distributed: dist,
          minReserve: minR,
          version: 1,
          updatedByUid: 'admin1',
          updatedAt: t0,
        });
      }

      // Pre-existing historical dispatch to test replay protection
      await setDoc(doc(db, 'dispatches', 'dsp-old'), {
        id: 'dsp-old',
        batchCode: 'DSP-OLD',
        timestamp: t0,
        note: 'Historical batch',
        locationsServed: 1,
        totals: { food: 100, water: 0, medicine: 0, rescue: 0 },
        algorithmVersion: 'RF-Det-1.0',
        createdByUid: 'coord1',
        createdByName: 'Coord User',
      });

      await setDoc(doc(db, 'emergencies', 'em-active'), {
        id: 'em-active',
        name: 'Kuttanad Sector',
        region: 'Alappuzha',
        lat: 9.4552,
        lng: 76.4326,
        population: 1200,
        severity: 'Critical',
        hazardType: 'Severe Flood',
        description: 'Rising water levels isolating low-lying homes awaiting clean water.',
        requirements: { food: 400, water: 2000, medicine: 40, rescue: 10 },
        status: 'active',
        reportedAt: t0,
        createdByUid: 'resp1',
        updatedByUid: 'resp1',
        updatedAt: t0,
      });

      await setDoc(doc(db, 'emergencies', 'em-resolved'), {
        id: 'em-resolved',
        name: 'Resolved Ward',
        region: 'Kottayam',
        lat: 9.5916,
        lng: 76.5222,
        population: 500,
        severity: 'Low',
        hazardType: 'Waterlogging',
        description: 'Water subsided and residents returned safely to homes.',
        requirements: { food: 0, water: 0, medicine: 0, rescue: 0 },
        status: 'resolved',
        reportedAt: t0,
        createdByUid: 'coord1',
        updatedByUid: 'coord1',
        updatedAt: t0,
      });

      await setDoc(doc(db, 'facilities', 'fac-1'), {
        id: 'fac-1',
        name: 'Kochi Hub',
        code: 'RC-01',
        category: 'relief_center',
        region: 'Ernakulam',
        address: 'Willingdon Port, Kochi',
        lat: 9.9312,
        lng: 76.2673,
        status: 'Operational',
        isAllocationHub: true,
        resources: { food: 1000, water: 10000, medicine: 100, rescue: 50 },
        capacityNote: 'Primary port hub',
        updatedByUid: 'admin1',
        updatedAt: t0,
      });
    });

    const unauth = testEnv.unauthenticatedContext().firestore();
    const unverified = testEnv
      .authenticatedContext('new1', { email: 'new@example.org', email_verified: false })
      .firestore();
    const newVerified = testEnv
      .authenticatedContext('new2', { email: 'new2@example.org', email_verified: true })
      .firestore();
    const resp = testEnv
      .authenticatedContext('resp1', { email: 'resp@example.org', email_verified: true })
      .firestore();
    const coord = testEnv
      .authenticatedContext('coord1', { email: 'coord@example.org', email_verified: true })
      .firestore();
    const admin = testEnv
      .authenticatedContext('admin1', { email: 'admin@example.org', email_verified: true })
      .firestore();

    // Unauthenticated & unverified blocked
    await assertFails(getDoc(doc(unauth, 'emergencies', 'em-active')));
    await assertFails(getDoc(doc(unverified, 'emergencies', 'em-active')));

    // Self-promotion blocked on create and update
    await assertFails(
      setDoc(doc(newVerified, 'users', 'new2'), {
        uid: 'new2',
        displayName: 'Sneaky User',
        role: 'admin',
        active: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }),
    );
    await assertSucceeds(
      setDoc(doc(newVerified, 'users', 'new2'), {
        uid: 'new2',
        displayName: 'New Responder',
        role: 'responder',
        active: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }),
    );
    await assertFails(
      updateDoc(doc(resp, 'users', 'resp1'), {
        role: 'coordinator',
        updatedAt: serverTimestamp(),
      }),
    );

    // PII isolation
    await assertSucceeds(getDoc(doc(resp, 'users', 'resp1', 'private', 'info')));
    await assertFails(getDoc(doc(resp, 'users', 'admin1', 'private', 'info')));
    await assertSucceeds(getDoc(doc(admin, 'users', 'resp1', 'private', 'info')));
    console.log('[PASS] Unauthenticated/unverified blocks, privilege escalation & PII isolation');

    // Responder facility status-only allowed; full edit/delete denied
    await assertSucceeds(
      updateDoc(doc(resp, 'facilities', 'fac-1'), {
        status: 'Limited Capacity',
        updatedByUid: 'resp1',
        updatedAt: serverTimestamp(),
      }),
    );
    await assertFails(
      updateDoc(doc(resp, 'facilities', 'fac-1'), {
        name: 'Hijacked Hub',
        updatedByUid: 'resp1',
        updatedAt: serverTimestamp(),
      }),
    );
    await assertFails(deleteDoc(doc(coord, 'facilities', 'fac-1')));

    // POSITIVE: Legitimate Coordinator restock succeeds WITHOUT any dispatch record
    await assertSucceeds(
      updateDoc(doc(coord, 'inventory', 'food'), {
        available: 1500,
        version: 2,
        updatedByUid: 'coord1',
        updatedAt: serverTimestamp(),
      }),
    );

    // NEGATIVE: Responder cannot restock or deduct inventory
    await assertFails(
      updateDoc(doc(resp, 'inventory', 'food'), {
        available: 1600,
        version: 3,
        updatedByUid: 'resp1',
        updatedAt: serverTimestamp(),
      }),
    );

    // NEGATIVE: Coordinator cannot disguise a deduction as a restock (available decreased)
    await assertFails(
      updateDoc(doc(coord, 'inventory', 'food'), {
        available: 1400,
        version: 3,
        updatedByUid: 'coord1',
        updatedAt: serverTimestamp(),
      }),
    );

    // NEGATIVE: Inventory deduction WITHOUT a matching dispatch record is denied
    await assertFails(
      updateDoc(doc(coord, 'inventory', 'food'), {
        available: 1400,
        distributed: 300,
        lastDispatchId: 'dsp-nonexistent',
        version: 3,
        updatedByUid: 'coord1',
        updatedAt: serverTimestamp(),
      }),
    );

    // NEGATIVE: Replaying an already-existing dispatch ID is denied
    await assertFails(
      updateDoc(doc(coord, 'inventory', 'food'), {
        available: 1400,
        distributed: 300,
        lastDispatchId: 'dsp-old',
        version: 3,
        updatedByUid: 'coord1',
        updatedAt: serverTimestamp(),
      }),
    );

    // NEGATIVE: Negative inventory & stale version denied
    await assertFails(
      updateDoc(doc(coord, 'inventory', 'food'), {
        available: -10,
        version: 3,
        updatedByUid: 'coord1',
        updatedAt: serverTimestamp(),
      }),
    );
    await assertFails(
      updateDoc(doc(coord, 'inventory', 'food'), {
        available: 1700,
        version: 2,
        updatedByUid: 'coord1',
        updatedAt: serverTimestamp(),
      }),
    );
    console.log('[PASS] Restock separation, replay guard, negative stock & version checks');

    // NEGATIVE (Direction 1): Dispatch creation WITHOUT inventory deduction is denied
    await assertFails(
      setDoc(doc(coord, 'dispatches', 'dsp-unbacked'), {
        id: 'dsp-unbacked',
        batchCode: 'DSP-UNBACKED',
        timestamp: serverTimestamp(),
        note: 'Unbacked dispatch attempt',
        locationsServed: 1,
        totals: { food: 100, water: 0, medicine: 0, rescue: 0 },
        algorithmVersion: 'RF-Det-1.0',
        createdByUid: 'coord1',
        createdByName: 'Coord User',
      }),
    );

    // NEGATIVE: Mismatched totals between dispatch (100) and inventory deduction (250) denied
    await assertFails(
      runTransaction(coord, async (tx) => {
        const foodRef = doc(coord, 'inventory', 'food');
        const foodSnap = await tx.get(foodRef);
        const curAvail = foodSnap.data()!.available as number;
        const curDist = foodSnap.data()!.distributed as number;
        const curVer = foodSnap.data()!.version as number;
        tx.update(foodRef, {
          available: curAvail - 250,
          distributed: curDist + 250,
          lastDispatchId: 'dsp-mismatch',
          version: curVer + 1,
          updatedByUid: 'coord1',
          updatedAt: serverTimestamp(),
        });
        tx.set(doc(coord, 'dispatches', 'dsp-mismatch'), {
          id: 'dsp-mismatch',
          batchCode: 'DSP-MISMATCH',
          timestamp: serverTimestamp(),
          note: 'Forged lower total',
          locationsServed: 1,
          totals: { food: 100, water: 0, medicine: 0, rescue: 0 },
          algorithmVersion: 'RF-Det-1.0',
          createdByUid: 'coord1',
          createdByName: 'Coord User',
        });
      }),
    );

    // NEGATIVE: Missing/wrong lastDispatchId on inventory during dispatch denied
    await assertFails(
      runTransaction(coord, async (tx) => {
        const foodRef = doc(coord, 'inventory', 'food');
        const foodSnap = await tx.get(foodRef);
        const curAvail = foodSnap.data()!.available as number;
        const curDist = foodSnap.data()!.distributed as number;
        const curVer = foodSnap.data()!.version as number;
        tx.update(foodRef, {
          available: curAvail - 100,
          distributed: curDist + 100,
          lastDispatchId: 'dsp-wrong-id',
          version: curVer + 1,
          updatedByUid: 'coord1',
          updatedAt: serverTimestamp(),
        });
        tx.set(doc(coord, 'dispatches', 'dsp-right-id'), {
          id: 'dsp-right-id',
          batchCode: 'DSP-RIGHT',
          timestamp: serverTimestamp(),
          note: 'Wrong cross-reference',
          locationsServed: 1,
          totals: { food: 100, water: 0, medicine: 0, rescue: 0 },
          algorithmVersion: 'RF-Det-1.0',
          createdByUid: 'coord1',
          createdByName: 'Coord User',
        });
      }),
    );

    // NEGATIVE: Sneaky deduction of a zero-total resource inside an otherwise valid dispatch denied
    await assertFails(
      runTransaction(coord, async (tx) => {
        const foodRef = doc(coord, 'inventory', 'food');
        const waterRef = doc(coord, 'inventory', 'water');
        const foodSnap = await tx.get(foodRef);
        const waterSnap = await tx.get(waterRef);
        tx.update(foodRef, {
          available: (foodSnap.data()!.available as number) - 100,
          distributed: (foodSnap.data()!.distributed as number) + 100,
          lastDispatchId: 'dsp-sneaky-water',
          version: (foodSnap.data()!.version as number) + 1,
          updatedByUid: 'coord1',
          updatedAt: serverTimestamp(),
        });
        tx.update(waterRef, {
          available: (waterSnap.data()!.available as number) - 500,
          distributed: (waterSnap.data()!.distributed as number) + 500,
          lastDispatchId: 'dsp-sneaky-water',
          version: (waterSnap.data()!.version as number) + 1,
          updatedByUid: 'coord1',
          updatedAt: serverTimestamp(),
        });
        tx.set(doc(coord, 'dispatches', 'dsp-sneaky-water'), {
          id: 'dsp-sneaky-water',
          batchCode: 'DSP-SNEAKY',
          timestamp: serverTimestamp(),
          note: 'Water omitted from totals',
          locationsServed: 1,
          totals: { food: 100, water: 0, medicine: 0, rescue: 0 },
          algorithmVersion: 'RF-Det-1.0',
          createdByUid: 'coord1',
          createdByName: 'Coord User',
        });
      }),
    );

    // NEGATIVE: Forged creator UID on dispatch denied
    await assertFails(
      runTransaction(coord, async (tx) => {
        const foodRef = doc(coord, 'inventory', 'food');
        const foodSnap = await tx.get(foodRef);
        tx.update(foodRef, {
          available: (foodSnap.data()!.available as number) - 100,
          distributed: (foodSnap.data()!.distributed as number) + 100,
          lastDispatchId: 'dsp-forged-uid',
          version: (foodSnap.data()!.version as number) + 1,
          updatedByUid: 'coord1',
          updatedAt: serverTimestamp(),
        });
        tx.set(doc(coord, 'dispatches', 'dsp-forged-uid'), {
          id: 'dsp-forged-uid',
          batchCode: 'DSP-FORGED',
          timestamp: serverTimestamp(),
          note: 'Wrong creator UID',
          locationsServed: 1,
          totals: { food: 100, water: 0, medicine: 0, rescue: 0 },
          algorithmVersion: 'RF-Det-1.0',
          createdByUid: 'admin1',
          createdByName: 'Admin User',
        });
      }),
    );

    // POSITIVE: Valid two-way atomic dispatch transaction succeeds (food + water)
    await assertSucceeds(
      runTransaction(coord, async (tx) => {
        const foodRef = doc(coord, 'inventory', 'food');
        const waterRef = doc(coord, 'inventory', 'water');
        const emRef = doc(coord, 'emergencies', 'em-active');
        const [foodSnap, waterSnap, emSnap] = await Promise.all([
          tx.get(foodRef),
          tx.get(waterRef),
          tx.get(emRef),
        ]);
        const emReq = emSnap.data()!.requirements as {
          food: number;
          water: number;
          medicine: number;
          rescue: number;
        };

        tx.update(foodRef, {
          available: (foodSnap.data()!.available as number) - 100,
          distributed: (foodSnap.data()!.distributed as number) + 100,
          lastDispatchId: 'dsp-valid-2way',
          version: (foodSnap.data()!.version as number) + 1,
          updatedByUid: 'coord1',
          updatedAt: serverTimestamp(),
        });
        tx.update(waterRef, {
          available: (waterSnap.data()!.available as number) - 500,
          distributed: (waterSnap.data()!.distributed as number) + 500,
          lastDispatchId: 'dsp-valid-2way',
          version: (waterSnap.data()!.version as number) + 1,
          updatedByUid: 'coord1',
          updatedAt: serverTimestamp(),
        });
        tx.update(emRef, {
          requirements: {
            ...emReq,
            food: emReq.food - 100,
            water: emReq.water - 500,
          },
          updatedByUid: 'coord1',
          updatedAt: serverTimestamp(),
        });
        tx.set(doc(coord, 'dispatches', 'dsp-valid-2way'), {
          id: 'dsp-valid-2way',
          batchCode: 'DSP-2026-002',
          timestamp: serverTimestamp(),
          note: 'Atomic verified two-way batch',
          locationsServed: 1,
          totals: { food: 100, water: 500, medicine: 0, rescue: 0 },
          algorithmVersion: 'RF-Det-1.0',
          createdByUid: 'coord1',
          createdByName: 'Coord User',
        });
        tx.set(doc(coord, 'dispatches', 'dsp-valid-2way', 'items', 'em-active'), {
          locationId: 'em-active',
          locationName: 'Kuttanad Sector',
          allocated: { food: 100, water: 500, medicine: 0, rescue: 0 },
          priorityRank: 1,
          priorityScore: 92.1,
        });
      }),
    );

    // POSITIVE: Subsequent restock still succeeds WITHOUT touching lastDispatchId
    await assertSucceeds(
      updateDoc(doc(coord, 'inventory', 'food'), {
        available: 2000,
        version: 4,
        updatedByUid: 'coord1',
        updatedAt: serverTimestamp(),
      }),
    );
    console.log('[PASS] Two-way atomic dispatch binding & post-dispatch restock');

    // Dispatch ledger strictly append-only (even for Admin)
    await assertFails(
      updateDoc(doc(admin, 'dispatches', 'dsp-valid-2way'), { note: 'Tampered' }),
    );
    await assertFails(deleteDoc(doc(admin, 'dispatches', 'dsp-valid-2way')));
    await assertFails(
      setDoc(doc(coord, 'dispatches', 'dsp-valid-2way', 'items', 'em-resolved'), {
        locationId: 'em-resolved',
        locationName: 'Late Injected Zone',
        allocated: { food: 10, water: 0, medicine: 0, rescue: 0 },
        priorityRank: 2,
        priorityScore: 10.0,
      }),
    );

    // Terminal state lock on resolved emergency
    await assertFails(
      updateDoc(doc(coord, 'emergencies', 'em-resolved'), {
        status: 'active',
        updatedByUid: 'coord1',
        updatedAt: serverTimestamp(),
      }),
    );
    await assertSucceeds(
      updateDoc(doc(admin, 'emergencies', 'em-resolved'), {
        status: 'active',
        updatedByUid: 'admin1',
        updatedAt: serverTimestamp(),
      }),
    );

    // Admin self-lockout prevention + role promotion
    await assertFails(
      updateDoc(doc(admin, 'users', 'admin1'), {
        role: 'responder',
        updatedAt: serverTimestamp(),
      }),
    );
    await assertSucceeds(
      updateDoc(doc(admin, 'users', 'resp1'), {
        role: 'coordinator',
        updatedAt: serverTimestamp(),
      }),
    );

    // Seed sentinel Admin-only
    await assertFails(
      setDoc(doc(coord, 'meta', 'seed_v1'), {
        seeded: true,
        version: 'v1',
        seededByUid: 'coord1',
        seededAt: serverTimestamp(),
      }),
    );
    await assertSucceeds(
      setDoc(doc(admin, 'meta', 'seed_v1'), {
        seeded: true,
        version: 'v1',
        seededByUid: 'admin1',
        seededAt: serverTimestamp(),
      }),
    );

    console.log('All ReliefFlow AI Firestore security rule assertions passed.');
  } finally {
    await testEnv.cleanup();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
