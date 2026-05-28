/**
 * Churn Risk Scoring Engine
 * Implements the weighted scoring model and computes derived fields.
 */

export function calculateDerivedFields(customer, weights = null) {
  // Use default weights if not custom configured
  const w = weights || {
    daysSinceActive: 0.30,
    monthlyLogins: 0.20,
    featureUsage: 0.20,
    paymentFailures: 0.15,
    supportTickets: 0.10,
    npsScore: 0.05
  };

  const today = new Date();
  
  // 1. Calculate days_since_active
  const lastActive = new Date(customer.last_active_date);
  const diffTime = Math.abs(today - lastActive);
  const daysSinceActive = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
  
  // 2. Churn Risk Score signals (each 0 - 100)
  
  // Days since active (30% weight)
  // >60 days = max score (100); <7 days = 0; intermediate is linear
  let activeScore = 0;
  if (daysSinceActive >= 60) {
    activeScore = 100;
  } else if (daysSinceActive > 7) {
    activeScore = ((daysSinceActive - 7) / (60 - 7)) * 100;
  }
  
  // Monthly logins (20% weight)
  // <2 logins/mo = 100; <5 logins/mo = 50; else 0
  let loginScore = 0;
  if (customer.monthly_logins < 2) {
    loginScore = 100;
  } else if (customer.monthly_logins < 5) {
    loginScore = 50;
  } else {
    loginScore = 0;
  }
  
  // Feature usage score (20% weight)
  // Lower usage = higher risk. Max feature usage score is 100.
  const featureUsageScore = Number(customer.feature_usage_score) || 0;
  const usageScore = 100 - featureUsageScore;
  
  // Payment failures (15% weight)
  // Any failure = elevated risk
  const paymentFailures = Number(customer.payment_failures) || 0;
  const paymentScore = paymentFailures > 0 ? 100 : 0;
  
  // Support tickets (10% weight)
  // >3 tickets = moderate risk signal
  const supportTickets = Number(customer.support_tickets) || 0;
  let ticketScore = 0;
  if (supportTickets > 3) {
    ticketScore = 100;
  } else if (supportTickets > 0) {
    ticketScore = (supportTickets / 3) * 100;
  }
  
  // NPS Score (5% weight)
  // Score <= 4 = detractor (100); <= 7 = passive (50); else promoter (0). Null/unanswered = 50.
  let npsScoreSignal = 50;
  if (customer.nps_score !== null && customer.nps_score !== undefined && customer.nps_score !== '') {
    const npsVal = Number(customer.nps_score);
    if (npsVal <= 4) {
      npsScoreSignal = 100;
    } else if (npsVal <= 7) {
      npsScoreSignal = 50;
    } else {
      npsScoreSignal = 0;
    }
  }
  
  // 3. Compute final weighted score
  let totalScore = (
    activeScore * w.daysSinceActive +
    loginScore * w.monthlyLogins +
    usageScore * w.featureUsage +
    paymentScore * w.paymentFailures +
    ticketScore * w.supportTickets +
    npsScoreSignal * w.npsScore
  );
  
  // Ensure score is bounded between 0 and 100
  totalScore = Math.max(0, Math.min(100, Math.round(totalScore)));
  
  // If customer is already churned, force risk score to 100 (or keep the original and mark label as churned)
  // Let's set it based on churned state. If churned is true, score is 100.
  const isChurned = customer.churned === true || customer.churned === 1 || customer.churned === 'true';
  const finalScore = isChurned ? 100 : totalScore;
  
  // 4. Assign Risk Label
  let churnRiskLabel = 'Low';
  if (isChurned) {
    churnRiskLabel = 'Churned';
  } else if (finalScore >= 76) {
    churnRiskLabel = 'Critical';
  } else if (finalScore >= 51) {
    churnRiskLabel = 'High';
  } else if (finalScore >= 26) {
    churnRiskLabel = 'Medium';
  } else {
    churnRiskLabel = 'Low';
  }
  
  // 5. Engagement Trend
  // Improving, Stable, Declining
  // Based on monthly logins, feature usage, and support tickets
  let engagementTrend = 'Stable';
  if (isChurned) {
    engagementTrend = 'Declining';
  } else if (featureUsageScore > 75 && customer.monthly_logins > 8) {
    engagementTrend = 'Improving';
  } else if (featureUsageScore < 30 || customer.monthly_logins < 3 || (supportTickets > 4 && daysSinceActive > 20)) {
    engagementTrend = 'Declining';
  }
  
  // 6. Predicted Churn Date
  // Estimated date of churn if no action taken (only for active customer with Medium, High, or Critical risk)
  let predictedChurnDate = null;
  if (!isChurned && finalScore > 25) {
    // Critical churns faster (7-30 days), High (30-90 days), Medium (90-180 days)
    let daysToChurn = 180;
    if (finalScore >= 76) {
      // Critical: 7 to 30 days
      daysToChurn = Math.round(7 + (1 - (finalScore - 76) / 24) * 23);
    } else if (finalScore >= 51) {
      // High: 30 to 90 days
      daysToChurn = Math.round(30 + (1 - (finalScore - 51) / 24) * 60);
    } else {
      // Medium: 90 to 180 days
      daysToChurn = Math.round(90 + (1 - (finalScore - 26) / 24) * 90);
    }
    
    const predictedDate = new Date();
    predictedDate.setDate(today.getDate() + daysToChurn);
    predictedChurnDate = predictedDate.toISOString().split('T')[0];
  }
  
  return {
    ...customer,
    days_since_active: daysSinceActive,
    churn_risk_score: finalScore,
    churn_risk_label: churnRiskLabel,
    engagement_trend: engagementTrend,
    predicted_churn_date: predictedChurnDate,
    churned: isChurned ? 1 : 0
  };
}
