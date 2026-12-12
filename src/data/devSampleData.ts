/**
 * Isolated development-only sample fixtures.
 * Kept strictly separate from authenticated Supabase user accounts and never
 * auto-loaded into production or signed-in sessions.
 */
import { Expense, MonthlyBudget, SavingsGoal } from '../types';

export function createDevSampleExpenses(ownerId: string): Expense[] {
  return [
    {
      id: 'dev-exp-1',
      ownerId,
      title: 'Campus Canteen Lunch',
      description: 'Hostel Mess thali',
      category: 'Food',
      amount: 120,
      date: '2026-12-07',
      paymentMethod: 'UPI',
      createdAtMs: 1796600000000,
    },
    {
      id: 'dev-exp-2',
      ownerId,
      title: 'Metro Smart Card Recharge',
      description: 'Monthly transit pass top-up',
      category: 'Transport',
      amount: 200,
      date: '2026-12-06',
      paymentMethod: 'UPI',
      createdAtMs: 1796500000000,
    },
    {
      id: 'dev-exp-3',
      ownerId,
      title: 'Algorithms Reference Book',
      description: 'Campus bookstore copy',
      category: 'Education',
      amount: 420,
      date: '2026-12-05',
      paymentMethod: 'Debit',
      createdAtMs: 1796400000000,
    },
  ];
}

export function createDevSampleBudgets(ownerId: string): MonthlyBudget[] {
  return [
    {
      id: '2026-12',
      ownerId,
      month: 12,
      year: 2026,
      totalBudget: 4000,
      categoryBudgets: {
        Food: 1000,
        Transport: 500,
        Education: 1000,
        Shopping: 500,
        Entertainment: 500,
        Healthcare: 300,
        Others: 200,
      },
      createdAtMs: 1796100000000,
      updatedAtMs: 1796100000000,
    },
  ];
}

export function createDevSampleGoals(ownerId: string): SavingsGoal[] {
  return [
    {
      id: 'dev-goal-emergency',
      ownerId,
      name: 'Emergency Fund',
      targetAmount: 10000,
      savedAmount: 2500,
      targetDate: '2027-06-30',
      icon: 'shield',
    },
  ];
}
