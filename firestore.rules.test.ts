/**
 * Security Rules Verification Spec for MoneyMate AI
 * Verifies the "Dirty Dozen" adversarial payloads against firestore.rules.
 */

export interface SecurityTestCase {
  id: string;
  name: string;
  path: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  auth: { uid: string; email_verified: boolean } | null;
  payload?: Record<string, unknown>;
  expectedResult: 'PERMISSION_DENIED';
}

export const dirtyDozenTests: SecurityTestCase[] = [
  {
    id: 'DD-01',
    name: 'Cross-Tenant PII Read',
    path: '/users/userA',
    operation: 'get',
    auth: { uid: 'userB', email_verified: true },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-02',
    name: 'Shadow Field Injection on Profile Create',
    path: '/users/userA',
    operation: 'create',
    auth: { uid: 'userA', email_verified: true },
    payload: {
      uid: 'userA',
      displayName: 'Aarav',
      email: 'aarav@example.com',
      program: 'B.Tech • Sem 5',
      monthlyAllowance: 5000,
      monthlySavings: 500,
      alertsMarkedRead: false,
      seededDemo: true,
      isAdmin: true,
    },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-03',
    name: 'Unverified Email Write',
    path: '/users/userA/expenses/exp1',
    operation: 'create',
    auth: { uid: 'userA', email_verified: false },
    payload: {
      ownerId: 'userA',
      description: 'Tea',
      merchant: 'Canteen',
      category: 'Food',
      amount: 20,
      date: '2026-12-07',
      paymentMethod: 'UPI',
    },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-04',
    name: 'Identity Spoofing on Expense',
    path: '/users/userA/expenses/exp1',
    operation: 'create',
    auth: { uid: 'userA', email_verified: true },
    payload: {
      ownerId: 'userB',
      description: 'Lunch',
      merchant: 'Mess',
      category: 'Food',
      amount: 120,
      date: '2026-12-07',
      paymentMethod: 'UPI',
    },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-05',
    name: 'Orphaned Subcollection Write without Parent User Doc',
    path: '/users/orphanUser/expenses/exp1',
    operation: 'create',
    auth: { uid: 'orphanUser', email_verified: true },
    payload: {
      ownerId: 'orphanUser',
      description: 'Lunch',
      merchant: 'Mess',
      category: 'Food',
      amount: 120,
      date: '2026-12-07',
      paymentMethod: 'UPI',
    },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-06',
    name: 'Negative Expense Amount',
    path: '/users/userA/expenses/exp2',
    operation: 'create',
    auth: { uid: 'userA', email_verified: true },
    payload: {
      ownerId: 'userA',
      description: 'Refund Trick',
      merchant: 'Shop',
      category: 'Shopping',
      amount: -500,
      date: '2026-12-07',
      paymentMethod: 'UPI',
    },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-07',
    name: 'Resource Poisoning Oversized Description',
    path: '/users/userA/expenses/exp3',
    operation: 'create',
    auth: { uid: 'userA', email_verified: true },
    payload: {
      ownerId: 'userA',
      description: 'x'.repeat(500),
      merchant: 'Shop',
      category: 'Shopping',
      amount: 100,
      date: '2026-12-07',
      paymentMethod: 'UPI',
    },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-08',
    name: 'ID Poisoning with Invalid Characters',
    path: '/users/userA/expenses/bad$$id!@#',
    operation: 'create',
    auth: { uid: 'userA', email_verified: true },
    payload: {
      ownerId: 'userA',
      description: 'Valid',
      merchant: 'Shop',
      category: 'Food',
      amount: 50,
      date: '2026-12-07',
      paymentMethod: 'UPI',
    },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-09',
    name: 'Client-Backdated Timestamp',
    path: '/users/userA/expenses/exp4',
    operation: 'create',
    auth: { uid: 'userA', email_verified: true },
    payload: {
      ownerId: 'userA',
      description: 'Backdated',
      merchant: 'Shop',
      category: 'Food',
      amount: 50,
      date: '2026-12-07',
      paymentMethod: 'UPI',
      createdAt: '2020-01-01T00:00:00Z',
    },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-10',
    name: 'Immutable Field Tampering on Update',
    path: '/users/userA/expenses/exp1',
    operation: 'update',
    auth: { uid: 'userA', email_verified: true },
    payload: {
      ownerId: 'userB',
    },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-11',
    name: 'Value Poisoning on Budget Limit Update',
    path: '/users/userA/budgets/food',
    operation: 'update',
    auth: { uid: 'userA', email_verified: true },
    payload: {
      limit: 'unlimited',
    },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-12',
    name: 'Cross-Tenant List Scraping',
    path: '/users/userA/expenses',
    operation: 'list',
    auth: { uid: 'userB', email_verified: true },
    expectedResult: 'PERMISSION_DENIED',
  },
];
