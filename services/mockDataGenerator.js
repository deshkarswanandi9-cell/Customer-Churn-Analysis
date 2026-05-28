/**
 * Mock Customer Data Generator
 * Generates realistic customer profiles with correlated churn signals.
 */

const FIRST_NAMES = [
  'Liam', 'Olivia', 'Noah', 'Emma', 'Oliver', 'Ava', 'Elijah', 'Charlotte', 'William', 'Sophia',
  'James', 'Amelia', 'Benjamin', 'Isabella', 'Lucas', 'Mia', 'Henry', 'Evelyn', 'Alexander', 'Harper',
  'Mason', 'Camila', 'Michael', 'Gianna', 'Ethan', 'Abigail', 'Daniel', 'Luna', 'Jacob', 'Ella',
  'Logan', 'Elizabeth', 'Jackson', 'Sofia', 'Levi', 'Avery', 'Sebastian', 'Scarlett', 'Mateo', 'Emily',
  'Jack', 'Aria', 'Owen', 'Penelope', 'Theodore', 'Chloe', 'Aiden', 'Layla', 'Samuel', 'Mila'
];

const LAST_NAMES = [
  'Smith', 'Johnson', 'Williams', 'Brown', 'Jones', 'Garcia', 'Miller', 'Davis', 'Rodriguez', 'Martinez',
  'Hernandez', 'Lopez', 'Gonzalez', 'Wilson', 'Anderson', 'Thomas', 'Taylor', 'Moore', 'Jackson', 'Martin',
  'Lee', 'Perez', 'Thompson', 'White', 'Harris', 'Sanchez', 'Clark', 'Ramirez', 'Lewis', 'Robinson',
  'Walker', 'Young', 'Allen', 'King', 'Wright', 'Scott', 'Torres', 'Nguyen', 'Hill', 'Flores',
  'Green', 'Adams', 'Nelson', 'Baker', 'Hall', 'Rivera', 'Campbell', 'Mitchell', 'Carter', 'Roberts'
];

const PLAN_DISTRIBUTION = [
  { type: 'Free', weight: 0.30 },
  { type: 'Basic', weight: 0.40 },
  { type: 'Pro', weight: 0.20 },
  { type: 'Enterprise', weight: 0.10 }
];

function getRandomItemByWeight(items) {
  const r = Math.random();
  let cumulativeWeight = 0;
  for (const item of items) {
    cumulativeWeight += item.weight;
    if (r <= cumulativeWeight) {
      return item.type;
    }
  }
  return items[items.length - 1].type;
}

function getRandomDateInPastMonths(months) {
  const today = new Date();
  const date = new Date(today.getFullYear(), today.getMonth() - Math.floor(Math.random() * months), Math.floor(Math.random() * 28) + 1);
  return date.toISOString().split('T')[0];
}

function addDaysToDate(dateStr, days) {
  const date = new Date(dateStr);
  date.setDate(date.getDate() + days);
  return date.toISOString().split('T')[0];
}

export function generateMockCustomers(count = 250) {
  const customers = [];
  const today = new Date();

  for (let i = 0; i < count; i++) {
    const firstName = FIRST_NAMES[Math.floor(Math.random() * FIRST_NAMES.length)];
    const lastName = LAST_NAMES[Math.floor(Math.random() * LAST_NAMES.length)];
    const name = `${firstName} ${lastName}`;
    const email = `${firstName.toLowerCase()}.${lastName.toLowerCase()}@example.com`;
    const customer_id = `CUST-${1000 + i}`;
    
    // 1. Plan Type
    const plan_type = getRandomItemByWeight(PLAN_DISTRIBUTION);

    // 2. Subscription Start Date (within the past 12 months)
    const subscription_start = getRandomDateInPastMonths(12);

    // 3. Establish Churn Status (target ~18% rate)
    // Churn probability factors:
    // - Free and Basic churn more than Pro/Enterprise
    let churnProb = 0.12;
    if (plan_type === 'Free') churnProb = 0.22;
    if (plan_type === 'Basic') churnProb = 0.18;
    if (plan_type === 'Pro') churnProb = 0.08;
    if (plan_type === 'Enterprise') churnProb = 0.04;

    const churned = Math.random() < churnProb;

    // 4. Generate Correlated Signals based on Churn status
    let last_active_date;
    let monthly_logins;
    let feature_usage_score;
    let support_tickets;
    let payment_failures;
    let nps_score = null;
    let churn_date = null;

    if (churned) {
      // Churned customers have low logins (0-4), high inactivity, lower usage, higher failures/tickets
      monthly_logins = Math.floor(Math.random() * 3); // 0 to 2 average
      feature_usage_score = Math.floor(Math.random() * 35); // 0 to 35
      support_tickets = Math.random() < 0.4 ? Math.floor(Math.random() * 6) + 3 : Math.floor(Math.random() * 3); // 40% chance of high tickets
      payment_failures = Math.random() < 0.3 ? Math.floor(Math.random() * 4) + 1 : 0; // 30% chance of payment failure
      
      // NPS is low (detractor) or unanswered
      nps_score = Math.random() < 0.7 ? Math.floor(Math.random() * 5) : null; // mostly 0-4

      // Churn date must be after subscription start
      const daysSinceStart = Math.ceil((today - new Date(subscription_start)) / (1000 * 60 * 60 * 24));
      const activeDays = Math.floor(Math.random() * Math.max(1, daysSinceStart - 10));
      
      churn_date = addDaysToDate(subscription_start, activeDays);
      // Last active is usually close to or on churn date
      last_active_date = addDaysToDate(churn_date, -Math.floor(Math.random() * 15));
      if (new Date(last_active_date) < new Date(subscription_start)) {
        last_active_date = subscription_start;
      }
    } else {
      // Active customers have healthy logins, recent activity, higher usage, few/no failures
      monthly_logins = Math.floor(Math.random() * 20) + 4; // 4 to 23 average
      feature_usage_score = Math.floor(Math.random() * 65) + 35; // 35 to 100
      support_tickets = Math.floor(Math.random() * 3); // 0 to 2
      payment_failures = Math.random() < 0.05 ? 1 : 0; // very low chance of payment failure
      
      // NPS is high or unanswered
      nps_score = Math.random() < 0.6 ? Math.floor(Math.random() * 4) + 7 : null; // mostly 7-10

      // Last active date is recent (past 30 days)
      const daysSinceLastActive = Math.floor(Math.random() * 25);
      const activeDate = new Date();
      activeDate.setDate(today.getDate() - daysSinceLastActive);
      last_active_date = activeDate.toISOString().split('T')[0];

      // Make sure last active date is not before subscription start
      if (new Date(last_active_date) < new Date(subscription_start)) {
        last_active_date = today.toISOString().split('T')[0];
      }
    }

    // Additional sanity check: dates must be reasonable
    if (new Date(last_active_date) > today) {
      last_active_date = today.toISOString().split('T')[0];
    }
    if (churn_date && new Date(churn_date) > today) {
      churn_date = today.toISOString().split('T')[0];
    }

    customers.push({
      customer_id,
      name,
      email,
      plan_type,
      subscription_start,
      last_active_date,
      monthly_logins,
      feature_usage_score,
      support_tickets,
      payment_failures,
      nps_score,
      churned,
      churn_date
    });
  }

  return customers;
}
