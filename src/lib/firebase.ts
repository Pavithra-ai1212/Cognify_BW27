import { initializeApp } from 'firebase/app';
import { GoogleAuthProvider, getAuth } from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);

// Enterprise Firestore requires explicitly passing firestoreDatabaseId (never rely on default)
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export interface ConnectionCheckResult {
  reachable: boolean;
  offline: boolean;
  permissionDenied: boolean;
  message: string;
}

/**
 * Verifies live reachability to the provisioned Enterprise Firestore database.
 * Does not expose or modify any application data.
 */
export async function testConnection(): Promise<ConnectionCheckResult> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return {
      reachable: true,
      offline: false,
      permissionDenied: false,
      message: 'Connected to Firestore Enterprise database.',
    };
  } catch (error) {
    const raw = error instanceof Error ? error.message : String(error);
    const offline = raw.toLowerCase().includes('the client is offline');
    const permissionDenied =
      raw.toLowerCase().includes('permission') || raw.includes('PERMISSION_DENIED');

    if (offline) {
      console.error('Please check your Firebase configuration.');
      return {
        reachable: false,
        offline: true,
        permissionDenied: false,
        message: 'Client is offline — check Firebase configuration.',
      };
    }

    // Reaching Firestore and receiving permission-denied before Phase 2 rules deploy confirms server connectivity.
    if (permissionDenied) {
      return {
        reachable: true,
        offline: false,
        permissionDenied: true,
        message: 'Firestore endpoint reachable (awaiting Phase 2 security rules).',
      };
    }

    return {
      reachable: false,
      offline: false,
      permissionDenied: false,
      message: raw,
    };
  }
}
