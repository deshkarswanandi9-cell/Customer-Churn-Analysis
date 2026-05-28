import sqlite3 from 'sqlite3';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import fs from 'fs';
import { calculateDerivedFields } from './services/churnEngine.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const dbPath = join(__dirname, 'churn_analysis.db');

const db = new sqlite3.Database(dbPath);

// Initialize DB schema
export function initDb() {
  return new Promise((resolve, reject) => {
    db.serialize(() => {
      // Create customers table
      db.run(`
        CREATE TABLE IF NOT EXISTS customers (
          customer_id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          email TEXT NOT NULL,
          plan_type TEXT NOT NULL,
          subscription_start TEXT NOT NULL,
          last_active_date TEXT NOT NULL,
          monthly_logins INTEGER NOT NULL,
          feature_usage_score REAL NOT NULL,
          support_tickets INTEGER NOT NULL,
          payment_failures INTEGER NOT NULL,
          nps_score INTEGER,
          churned INTEGER DEFAULT 0,
          churn_date TEXT,
          
          -- Outreach & Notes (CSM CRM features)
          contacted INTEGER DEFAULT 0,
          notes TEXT,
          flagged INTEGER DEFAULT 0,
          ai_recommendation TEXT
        )
      `, (err) => {
        if (err) return reject(err);
      });

      // Create settings table for custom scoring weights
      db.run(`
        CREATE TABLE IF NOT EXISTS settings (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL
        )
      `, (err) => {
        if (err) return reject(err);
        resolve();
      });
    });
  });
}

// Pricing mapping for MRR calculations
export const PLAN_PRICING = {
  'Free': 0,
  'Basic': 29,
  'Pro': 99,
  'Enterprise': 499
};

// Clear all customers
export function clearCustomers() {
  return new Promise((resolve, reject) => {
    db.run('DELETE FROM customers', (err) => {
      if (err) reject(err);
      else resolve();
    });
  });
}

// Insert or update customers in batch
export async function saveCustomers(customersList, weights = null) {
  return new Promise((resolve, reject) => {
    db.serialize(() => {
      db.run('BEGIN TRANSACTION');
      const stmt = db.prepare(`
        INSERT OR REPLACE INTO customers (
          customer_id, name, email, plan_type, subscription_start, last_active_date,
          monthly_logins, feature_usage_score, support_tickets, payment_failures,
          nps_score, churned, churn_date, contacted, notes, flagged, ai_recommendation
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      try {
        for (const customer of customersList) {
          // Compute derived fields
          const scored = calculateDerivedFields(customer, weights);
          
          stmt.run([
            scored.customer_id,
            scored.name,
            scored.email,
            scored.plan_type,
            scored.subscription_start,
            scored.last_active_date,
            scored.monthly_logins,
            scored.feature_usage_score,
            scored.support_tickets,
            scored.payment_failures,
            scored.nps_score === null || scored.nps_score === '' ? null : Number(scored.nps_score),
            scored.churned ? 1 : 0,
            scored.churn_date || null,
            customer.contacted ? 1 : 0,
            customer.notes || null,
            customer.flagged ? 1 : 0,
            customer.ai_recommendation || null
          ]);
        }
        stmt.finalize();
        db.run('COMMIT', (err) => {
          if (err) reject(err);
          else resolve();
        });
      } catch (err) {
        db.run('ROLLBACK');
        reject(err);
      }
    });
  });
}

// Get weights from settings or return defaults
export function getWeights() {
  return new Promise((resolve) => {
    db.get("SELECT value FROM settings WHERE key = 'scoring_weights'", (err, row) => {
      if (err || !row) {
        resolve({
          daysSinceActive: 0.30,
          monthlyLogins: 0.20,
          featureUsage: 0.20,
          paymentFailures: 0.15,
          supportTickets: 0.10,
          npsScore: 0.05
        });
      } else {
        try {
          resolve(JSON.parse(row.value));
        } catch {
          resolve({
            daysSinceActive: 0.30,
            monthlyLogins: 0.20,
            featureUsage: 0.20,
            paymentFailures: 0.15,
            supportTickets: 0.10,
            npsScore: 0.05
          });
        }
      }
    });
  });
}

// Save custom weights
export function saveWeights(weights) {
  return new Promise((resolve, reject) => {
    db.run(
      "INSERT OR REPLACE INTO settings (key, value) VALUES ('scoring_weights', ?)",
      [JSON.stringify(weights)],
      (err) => {
        if (err) reject(err);
        else resolve();
      }
    );
  });
}

// Query customers with filter, sort, search
export async function getCustomers({
  search = '',
  planType = '',
  riskLabel = '',
  status = '', // 'Active' or 'Churned'
  sortBy = 'name',
  sortOrder = 'ASC',
  limit = 1000,
  offset = 0
} = {}, weights) {
  return new Promise((resolve, reject) => {
    let sql = 'SELECT * FROM customers WHERE 1=1';
    const params = [];

    if (search) {
      sql += ' AND (name LIKE ? OR email LIKE ?)';
      params.push(`%${search}%`, `%${search}%`);
    }

    if (planType) {
      sql += ' AND plan_type = ?';
      params.push(planType);
    }

    if (status) {
      if (status === 'Churned') {
        sql += ' AND churned = 1';
      } else if (status === 'Active') {
        sql += ' AND churned = 0';
      }
    }

    db.all(sql, params, (err, rows) => {
      if (err) return reject(err);

      // Map rows, compute scores dynamically with current weights
      let customers = rows.map(r => calculateDerivedFields({
        ...r,
        churned: r.churned === 1,
        contacted: r.contacted === 1,
        flagged: r.flagged === 1
      }, weights));

      // Post-filter by risk label since it's a derived field
      if (riskLabel) {
        customers = customers.filter(c => c.churn_risk_label === riskLabel);
      }

      // Sort
      customers.sort((a, b) => {
        let valA = a[sortBy];
        let valB = b[sortBy];

        // Handle string casing and nulls
        if (typeof valA === 'string') valA = valA.toLowerCase();
        if (typeof valB === 'string') valB = valB.toLowerCase();
        
        if (valA === null || valA === undefined) return 1;
        if (valB === null || valB === undefined) return -1;

        if (valA < valB) return sortOrder === 'ASC' ? -1 : 1;
        if (valA > valB) return sortOrder === 'ASC' ? 1 : -1;
        return 0;
      });

      // Paginate
      const totalCount = customers.length;
      const paginated = customers.slice(offset, offset + limit);

      resolve({
        customers: paginated,
        total: totalCount
      });
    });
  });
}

// Fetch single customer by ID
export function getCustomerById(id, weights) {
  return new Promise((resolve, reject) => {
    db.get('SELECT * FROM customers WHERE customer_id = ?', [id], (err, row) => {
      if (err) return reject(err);
      if (!row) return resolve(null);
      resolve(calculateDerivedFields({
        ...row,
        churned: row.churned === 1,
        contacted: row.contacted === 1,
        flagged: row.flagged === 1
      }, weights));
    });
  });
}

// Update single customer notes / tags / actions
export function updateCustomerCRM(id, { contacted, notes, flagged, ai_recommendation }) {
  return new Promise((resolve, reject) => {
    const fields = [];
    const params = [];

    if (contacted !== undefined) {
      fields.push('contacted = ?');
      params.push(contacted ? 1 : 0);
    }
    if (notes !== undefined) {
      fields.push('notes = ?');
      params.push(notes);
    }
    if (flagged !== undefined) {
      fields.push('flagged = ?');
      params.push(flagged ? 1 : 0);
    }
    if (ai_recommendation !== undefined) {
      fields.push('ai_recommendation = ?');
      params.push(ai_recommendation);
    }

    if (fields.length === 0) return resolve();

    params.push(id);
    db.run(`UPDATE customers SET ${fields.join(', ')} WHERE customer_id = ?`, params, function(err) {
      if (err) reject(err);
      else resolve(this.changes > 0);
    });
  });
}

// Compute dashboard / global aggregated stats
export async function getDashboardStats(weights) {
  return new Promise((resolve, reject) => {
    db.all('SELECT * FROM customers', async (err, rows) => {
      if (err) return reject(err);

      const customers = rows.map(r => calculateDerivedFields({
        ...r,
        churned: r.churned === 1,
        contacted: r.contacted === 1,
        flagged: r.flagged === 1
      }, weights));

      const totalCustomers = customers.length;
      if (totalCustomers === 0) {
        return resolve({
          totalCustomers: 0,
          churnedCustomers: 0,
          churnRate: 0,
          avgRiskScore: 0,
          criticalRiskCount: 0,
          mrrAtRisk: 0,
          byPlan: {},
          riskDistribution: { Low: 0, Medium: 0, High: 0, Critical: 0 },
          churnDrivers: []
        });
      }

      const churnedCustomers = customers.filter(c => c.churned).length;
      const churnRate = totalCustomers > 0 ? ((churnedCustomers / totalCustomers) * 100).toFixed(1) : 0;
      
      const activeCustomers = customers.filter(c => !c.churned);
      const avgRiskScore = activeCustomers.length > 0 
        ? Math.round(activeCustomers.reduce((acc, c) => acc + c.churn_risk_score, 0) / activeCustomers.length)
        : 0;

      const criticalRiskCount = customers.filter(c => c.churn_risk_label === 'Critical').length;

      // MRR calculation
      let mrrAtRisk = 0;
      customers.forEach(c => {
        if (!c.churned && (c.churn_risk_label === 'High' || c.churn_risk_label === 'Critical')) {
          mrrAtRisk += PLAN_PRICING[c.plan_type] || 0;
        }
      });

      // Risk Distribution count
      const riskDistribution = { Low: 0, Medium: 0, High: 0, Critical: 0 };
      customers.forEach(c => {
        if (!c.churned) {
          riskDistribution[c.churn_risk_label] = (riskDistribution[c.churn_risk_label] || 0) + 1;
        }
      });

      // Churn by Plan Type
      // Format for bar chart: { plan: 'Pro', active: 50, churned: 10 }
      const planStats = {};
      customers.forEach(c => {
        if (!planStats[c.plan_type]) {
          planStats[c.plan_type] = { active: 0, churned: 0 };
        }
        if (c.churned) {
          planStats[c.plan_type].churned++;
        } else {
          planStats[c.plan_type].active++;
        }
      });
      const churnByPlan = Object.keys(planStats).map(plan => ({
        plan,
        active: planStats[plan].active,
        churned: planStats[plan].churned
      }));

      // Churn Rate Over Time (using churn_date or subscription_start)
      // Group by month of the past 12 months
      const months = [];
      const today = new Date();
      for (let i = 11; i >= 0; i--) {
        const d = new Date(today.getFullYear(), today.getMonth() - i, 1);
        months.push(d.toLocaleString('default', { month: 'short', year: '2-digit' }));
      }

      // Generate actual cohort churn trend based on subscription_start and churn_date
      const churnRateOverTime = months.map((monthStr, idx) => {
        // Find how many were active and how many churned in that specific calendar month
        // For simulation, let's map the months realistically based on data
        let totalActiveInMonth = 0;
        let churnedInMonth = 0;

        customers.forEach(c => {
          const subDate = new Date(c.subscription_start);
          const cMonthStr = subDate.toLocaleString('default', { month: 'short', year: '2-digit' });
          
          // Simplified timeline:
          // A customer is part of this month if they subscribed before or during this month,
          // and either haven't churned or churned after this month.
          const subMonthIdx = months.findIndex(m => m === cMonthStr);
          if (subMonthIdx !== -1 && subMonthIdx <= idx) {
            if (c.churned && c.churn_date) {
              const churnD = new Date(c.churn_date);
              const churnMonthStr = churnD.toLocaleString('default', { month: 'short', year: '2-digit' });
              const churnMonthIdx = months.findIndex(m => m === churnMonthStr);
              if (churnMonthIdx !== -1 && churnMonthIdx === idx) {
                churnedInMonth++;
              }
              if (churnMonthIdx === -1 || churnMonthIdx >= idx) {
                totalActiveInMonth++;
              }
            } else {
              totalActiveInMonth++;
            }
          }
        });

        const rate = totalActiveInMonth > 0 ? ((churnedInMonth / totalActiveInMonth) * 100).toFixed(1) : 0;
        return {
          month: monthStr,
          rate: Number(rate),
          churned: churnedInMonth
        };
      });

      // Churn Drivers Analysis (contributions of signals)
      // We calculate correlation between signals and churned status
      const activeCount = customers.filter(c => !c.churned).length;
      const churnedCount = customers.filter(c => c.churned).length;

      let avgDaysActiveChurned = 0;
      let avgFeatureUsageChurned = 0;
      let avgPaymentFailuresChurned = 0;
      let mostCommonPlanChurned = 'N/A';

      if (churnedCount > 0) {
        const churnedList = customers.filter(c => c.churned);
        
        avgDaysActiveChurned = Math.round(
          churnedList.reduce((acc, c) => acc + c.days_since_active, 0) / churnedCount
        );
        avgFeatureUsageChurned = Math.round(
          churnedList.reduce((acc, c) => acc + c.feature_usage_score, 0) / churnedCount
        );
        avgPaymentFailuresChurned = Number(
          (churnedList.reduce((acc, c) => acc + c.payment_failures, 0) / churnedCount).toFixed(2)
        );

        const planCounts = {};
        churnedList.forEach(c => {
          planCounts[c.plan_type] = (planCounts[c.plan_type] || 0) + 1;
        });
        let maxCount = 0;
        Object.keys(planCounts).forEach(p => {
          if (planCounts[p] > maxCount) {
            maxCount = planCounts[p];
            mostCommonPlanChurned = p;
          }
        });
      }

      // Feature Usage vs Churn Scatter Plot data (limit to 100 points to keep chart performant)
      const usageVsChurnScatter = customers.slice(0, 100).map(c => ({
        customer_id: c.customer_id,
        name: c.name,
        featureUsage: c.feature_usage_score,
        logins: c.monthly_logins,
        riskScore: c.churn_risk_score,
        status: c.churned ? 'Churned' : 'Active'
      }));

      // Days Since Active Histogram
      // Buckets: 0-7, 8-15, 16-30, 31-60, 60+
      const activeBuckets = { '0-7d': 0, '8-15d': 0, '16-30d': 0, '31-60d': 0, '60d+': 0 };
      customers.forEach(c => {
        if (!c.churned) {
          const d = c.days_since_active;
          if (d <= 7) activeBuckets['0-7d']++;
          else if (d <= 15) activeBuckets['8-15d']++;
          else if (d <= 30) activeBuckets['16-30d']++;
          else if (d <= 60) activeBuckets['31-60d']++;
          else activeBuckets['60d+']++;
        }
      });
      const daysSinceActiveDist = Object.keys(activeBuckets).map(bucket => ({
        range: bucket,
        count: activeBuckets[bucket]
      }));

      // Top 5 At-Risk Customers
      const topAtRisk = customers
        .filter(c => !c.churned)
        .sort((a, b) => b.churn_risk_score - a.churn_risk_score)
        .slice(0, 5);

      resolve({
        totalCustomers,
        churnedCustomers,
        churnRate: Number(churnRate),
        avgRiskScore,
        criticalRiskCount,
        mrrAtRisk,
        riskDistribution,
        churnByPlan,
        churnRateOverTime,
        usageVsChurnScatter,
        daysSinceActiveDist,
        topAtRisk,
        avgDaysActiveChurned,
        avgFeatureUsageChurned,
        avgPaymentFailuresChurned,
        mostCommonPlanChurned
      });
    });
  });
}
