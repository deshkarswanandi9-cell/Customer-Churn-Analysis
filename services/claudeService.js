import Anthropic from '@anthropic-ai/sdk';
import dotenv from 'dotenv';

dotenv.config();

const apiKey = process.env.ANTHROPIC_API_KEY;
let anthropicClient = null;

if (apiKey && apiKey.trim() !== '') {
  anthropicClient = new Anthropic({ apiKey });
}

/**
 * Generate a personalized recommendation for a single customer.
 */
export async function getCustomerRecommendation(profile) {
  const prompt = `You are a customer success manager. Here is one customer's profile:

- Plan: ${profile.plan_type}
- Subscription age: ${profile.months || 12} months
- Days since last active: ${profile.days_since_active}
- Monthly logins: ${profile.monthly_logins}
- Feature usage score: ${profile.feature_usage_score}/100
- Support tickets: ${profile.support_tickets}
- Payment failures: ${profile.payment_failures}
- NPS score: ${profile.nps_score || 'N/A'}
- Risk label: ${profile.churn_risk_label}

Write a brief (3-5 sentence) personalized retention recommendation for this customer. 
Be specific about what to do, when, and how. Mention the specific risk signals you see.`;

  if (anthropicClient) {
    try {
      const response = await anthropicClient.messages.create({
        model: 'claude-3-5-sonnet-20241022',
        max_tokens: 500,
        messages: [{ role: 'user', content: prompt }]
      });
      return response.content[0].text;
    } catch (error) {
      console.error('Error calling Anthropic API for customer recommendation:', error);
      // Fallback to simulator on API error
    }
  }

  // High-fidelity Simulator Fallback
  return simulateCustomerRecommendation(profile);
}

/**
 * Generate global churn insights.
 */
export async function getGlobalInsights(summary) {
  const atRiskList = summary.topAtRisk.map(c => `- ${c.name} (${c.plan_type} Plan, Risk: ${c.churn_risk_score}%, Logins: ${c.monthly_logins}/mo)`).join('\n');
  const prompt = `You are a customer success analyst. Analyze the following customer data summary and provide:
1. Top 3 churn drivers (with supporting data)
2. Highest-risk customer segments and why
3. 5 specific, actionable retention strategies tailored to these patterns
4. Early warning signals to monitor going forward

Customer Data Summary:
- Total customers: ${summary.totalCustomers}
- Churn rate: ${summary.churnRate}%
- Avg days since last active (churned): ${summary.avgDaysActiveChurned}
- Most common plan among churned: ${summary.mostCommonPlanChurned}
- Avg feature usage score (churned): ${summary.avgFeatureUsageChurned}
- Avg payment failures (churned): ${summary.avgPaymentFailuresChurned}
- Top 5 at-risk customers:
${atRiskList}

Be specific, data-driven, and concise. Format in clear sections.`;

  if (anthropicClient) {
    try {
      const response = await anthropicClient.messages.create({
        model: 'claude-3-5-sonnet-20241022',
        max_tokens: 1500,
        messages: [{ role: 'user', content: prompt }]
      });
      return response.content[0].text;
    } catch (error) {
      console.error('Error calling Anthropic API for global insights:', error);
      // Fallback to simulator on API error
    }
  }

  // High-fidelity Simulator Fallback
  return simulateGlobalInsights(summary, atRiskList);
}

// ==========================================
// High-Fidelity Local Simulation Generators
// ==========================================

function simulateCustomerRecommendation(profile) {
  const name = profile.name || 'this customer';
  const plan = profile.plan_type || 'Basic';
  const score = profile.churn_risk_score;
  const daysActive = profile.days_since_active;
  const logins = profile.monthly_logins;
  const usage = profile.feature_usage_score;
  const tickets = profile.support_tickets;
  const failures = profile.payment_failures;
  const nps = profile.nps_score;

  if (profile.churned === 1 || profile.churn_risk_label === 'Churned') {
    return `Customer ${name} has already churned from their ${plan} plan. Focus immediate efforts on conducting a post-churn exit survey within 48 hours to capture qualitative reasons for cancellation. If their history shows high historical usage, schedule a win-back email sequence in 14 days, offering a 30% discount for 3 months to rejoin, focusing on any newly released product features that address their previous complaints.`;
  }

  if (score >= 76) {
    // Critical
    let triggers = [];
    if (daysActive > 30) triggers.push(`prolonged inactivity of ${daysActive} days`);
    if (failures > 0) triggers.push(`${failures} payment failures`);
    if (logins < 2) triggers.push(`very low logins (${logins}/mo)`);
    if (usage < 30) triggers.push(`low feature engagement (${usage}/100)`);
    
    return `CRITICAL INTERVENTION REQUIRED: Contact ${name} immediately (within 24 hours) via personalized outreach from their assigned Customer Success Manager. The primary risk triggers include ${triggers.join(' and ')}. ${failures > 0 ? 'Coordinate with the billing team to offer a grace period or alternative payment method to resolve the billing issue.' : 'Provide a direct booking link to schedule a 1-on-1 walkthrough to re-onboard them, focusing on unlocking values in features they haven\'t used yet.'} Offer a temporary 20% billing credit to prevent near-term contract termination.`;
  }

  if (score >= 51) {
    // High
    return `HIGH CHURN RISK: Schedule a targeted re-engagement email campaign for ${name} within the next 3 days. Since their feature usage score is ${usage}/100 and they have ${tickets} support tickets, they are likely experiencing friction or a lack of realized value. Offer an exclusive training webinar or a custom quick-start guide targeting their plan tier (${plan}). Monitor their login frequency closely over the next 14 days; if logins remain below 3/month, elevate to personal outreach.`;
  }

  if (score >= 26) {
    // Medium
    return `MODERATE CHURN RISK: Trigger an automated, value-focused newsletter highlighting new feature updates and product tips relevant to their ${plan} tier. With a support ticket count of ${tickets} and NPS of ${nps || 'N/A'}, we should ensure their open tickets are resolved and follow up with a customer satisfaction email. Add them to a monthly check-in cohort and encourage engagement with our community forums to build long-term sticky usage.`;
  }

  // Low
  return `LOW RISK (HEALTHY CUSTOMER): Customer ${name} is demonstrating healthy engagement metrics with ${logins} logins/mo and a feature usage score of ${usage}/100 on their ${plan} plan. No immediate retention outreach is needed. Consider adding them to our advocacy pipeline, targeting them for an upsell to the next tier within the next quarterly business review (QBR), or asking for a referral/G2 review.`;
}

function simulateGlobalInsights(summary, atRiskList) {
  return `### Executive Churn Analysis & Retention Strategy Report

Based on a cohort analysis of **${summary.totalCustomers} total customers** with a churn rate of **${summary.churnRate}%**, we have identified the following churn vectors, risk clusters, and retention playbooks.

---

### 1. Top 3 Churn Drivers

1. **Inactivity & Engagement Fade (Primary Driver)**
   - **Supporting Data:** Churned customers have an average of **${summary.avgDaysActiveChurned} days since their last login**, with an average feature usage score of only **${summary.avgFeatureUsageChurned}/100**. This indicates that churn is rarely sudden; it is preceded by a multi-week decay in product usage, where customers stop logging in and fail to adopt key core features.
   
2. **Friction in Billing & Payment Failures**
   - **Supporting Data:** Churned customers average **${summary.avgPaymentFailuresChurned} payment failures** prior to cancellation. Dunning processes and failed credit cards are triggering silent churn, where customers are cancelled due to credit card expirations rather than active dissatisfaction.
   
3. **Plan Tier Friction & Price-to-Value Disconnect**
   - **Supporting Data:** The **${summary.mostCommonPlanChurned} plan** is the most common tier among cancelled accounts. This suggests a disconnect in onboarding value or pricing misalignment in this particular segment, where users struggle to justify the monthly cost relative to features utilized.

---

### 2. Highest-Risk Customer Segments

*   **The "Slipping Giants" (Enterprise & Pro on Decline):** Customers with high MRR but declining monthly logins and feature usage scores under 40. They have high contract values, making them high-priority targets.
*   **The "Silent Cancellers" (Billing Failures):** Accounts with outstanding payment failures. They represent "involuntary churn" that can be recovered through automated card updates and flexible billing cycles.
*   **The "Unresolved Friction" Segment:** Users with high support ticket counts (>4) combined with low NPS scores (≤4). These customers are actively frustrated and will churn immediately upon contract renewal.

---

### 3. Actionable Retention Strategies

1. **Implement Automated Dunning & Grace Periods**
   - **Action:** Setup automated email and in-app notifications upon payment failure. Provide a 7-day grace period where service remains uninterrupted while offering alternative payment methods (e.g., ACH, PayPal).
   
2. **Trigger Behavior-Based Re-Engagement Workflows**
   - **Action:** Establish automated triggers when a user's monthly logins drop below 3 or feature usage falls by >25% month-over-month. Dispatch targeted, helpful content showing how to solve specific use cases.
   
3. **Dedicated Customer Success Intervention for "At-Risk" Accounts**
   - **Action:** Assign the Customer Success team to run personal outreach for accounts with a Churn Risk Score > 50%. Focus on the top 5 at-risk accounts:
${atRiskList.replace(/- /g, '     - ')}
   
4. **Value Optimization & Downselling Options**
   - **Action:** Rather than allowing a Pro/Enterprise customer to cancel entirely, offer a self-serve downsell option to a Basic or Free tier. This preserves the customer relationship and data, facilitating future win-backs.
   
5. **Onboarding Playbooks for ${summary.mostCommonPlanChurned} Users**
   - **Action:** Revamp the product walkthroughs specifically for the ${summary.mostCommonPlanChurned} plan. Implement a checklists system that guides users to perform key value-producing actions within their first 14 days.

---

### 4. Early Warning Signals to Monitor

*   **Logins Velocity:** A drop in logins to less than 2 times per week for accounts in their first 90 days.
*   **Support Ticket Age:** Tickets open for more than 5 days without resolution.
*   **Payment Retry Count:** Accounts hitting 3+ payment retries in a single billing cycle.
*   **NPS Drop:** Any customer drop in NPS from active promoter (9-10) to passive/detractor (≤6).`;
}
