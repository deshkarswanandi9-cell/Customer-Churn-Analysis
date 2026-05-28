import express from 'express';
import cors from 'cors';
import multer from 'multer';
import Papa from 'papaparse';
import dotenv from 'dotenv';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import fs from 'fs';

import {
  initDb,
  clearCustomers,
  saveCustomers,
  getCustomers,
  getCustomerById,
  updateCustomerCRM,
  getDashboardStats,
  getWeights,
  saveWeights
} from './db.js';
import { generateMockCustomers } from './services/mockDataGenerator.js';
import { getCustomerRecommendation, getGlobalInsights } from './services/claudeService.js';
import { calculateDerivedFields } from './services/churnEngine.js';

dotenv.config();

const __dirname = dirname(fileURLToPath(import.meta.url));
const app = express();
const port = process.env.PORT || 3001;

app.use(cors());
app.use(express.json());

// Set up file upload storage in-memory
const upload = multer({ storage: multer.memoryStorage() });

// Global cached insights (to prevent repeated expensive API calls)
let cachedGlobalInsights = null;

// Initialize Database
initDb().then(() => {
  console.log('SQLite database initialized successfully.');
}).catch(err => {
  console.error('Failed to initialize SQLite database:', err);
});

// Helper for schema validation
const REQUIRED_CSV_FIELDS = [
  'customer_id',
  'name',
  'email',
  'plan_type',
  'subscription_start',
  'last_active_date',
  'monthly_logins',
  'feature_usage_score',
  'support_tickets',
  'payment_failures'
];

/**
 * Routes
 */

// 1. Get Customers List (Sortable, Filterable, Searchable)
app.get('/api/customers', async (req, res) => {
  try {
    const { search, planType, riskLabel, status, sortBy, sortOrder, limit, offset } = req.query;
    const weights = await getWeights();
    
    const result = await getCustomers({
      search,
      planType,
      riskLabel,
      status,
      sortBy: sortBy || 'name',
      sortOrder: sortOrder || 'ASC',
      limit: limit ? parseInt(limit) : 1000,
      offset: offset ? parseInt(offset) : 0
    }, weights);
    
    res.json(result);
  } catch (error) {
    console.error('Error fetching customers:', error);
    res.status(500).json({ error: 'Failed to retrieve customers.' });
  }
});

// 2. Get Single Customer
app.get('/api/customers/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const weights = await getWeights();
    const customer = await getCustomerById(id, weights);
    
    if (!customer) {
      return res.status(404).json({ error: 'Customer not found.' });
    }
    
    res.json(customer);
  } catch (error) {
    console.error('Error fetching customer:', error);
    res.status(500).json({ error: 'Failed to retrieve customer details.' });
  }
});

// 3. Update Customer CRM actions (contacted, notes, flagged, recommendation)
app.put('/api/customers/:id/crm', async (req, res) => {
  try {
    const { id } = req.params;
    const { contacted, notes, flagged, ai_recommendation } = req.body;
    
    const updated = await updateCustomerCRM(id, { contacted, notes, flagged, ai_recommendation });
    
    if (!updated) {
      return res.status(404).json({ error: 'Customer not found.' });
    }
    
    res.json({ message: 'Customer record updated successfully.' });
  } catch (error) {
    console.error('Error updating customer CRM info:', error);
    res.status(500).json({ error: 'Failed to update customer CRM info.' });
  }
});

// 4. Get Dashboard Statistics
app.get('/api/stats', async (req, res) => {
  try {
    const weights = await getWeights();
    const stats = await getDashboardStats(weights);
    res.json(stats);
  } catch (error) {
    console.error('Error computing dashboard statistics:', error);
    res.status(500).json({ error: 'Failed to compute stats.' });
  }
});

// 5. Get and Update Scoring Weights
app.get('/api/weights', async (req, res) => {
  try {
    const weights = await getWeights();
    res.json(weights);
  } catch (error) {
    res.status(500).json({ error: 'Failed to retrieve weights.' });
  }
});

app.post('/api/weights', async (req, res) => {
  try {
    const newWeights = req.body;
    
    // Validate weight sum is ~1.0 (to keep math sound)
    const sum = Object.values(newWeights).reduce((a, b) => a + b, 0);
    if (Math.abs(sum - 1.0) > 0.01) {
      return res.status(400).json({ error: 'Weights must sum to 1.0 (100%).' });
    }

    await saveWeights(newWeights);

    // After updating weights, we select all customers and re-save them to update database cache
    const { customers } = await getCustomers({ limit: 10000 });
    await saveCustomers(customers, newWeights);

    // Invalidate cached global insights
    cachedGlobalInsights = null;

    res.json({ message: 'Weights updated and customer scores recalculated successfully.', weights: newWeights });
  } catch (error) {
    console.error('Error updating weights:', error);
    res.status(500).json({ error: 'Failed to update scoring weights.' });
  }
});

// 6. CSV Upload and Ingestion
app.post('/api/upload', upload.single('file'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'No file uploaded.' });
    }

    const csvData = req.file.buffer.toString('utf-8');
    
    // Parse CSV
    const parsed = Papa.parse(csvData, {
      header: true,
      skipEmptyLines: true,
      dynamicTyping: true
    });

    if (parsed.errors.length > 0 && parsed.data.length === 0) {
      return res.status(400).json({ error: 'Failed to parse CSV.', details: parsed.errors });
    }

    const headers = parsed.meta.fields || [];
    
    // Validate Headers
    const missingHeaders = REQUIRED_CSV_FIELDS.filter(f => !headers.includes(f));
    if (missingHeaders.length > 0) {
      return res.status(400).json({ 
        error: 'Invalid CSV schema.', 
        missingFields: missingHeaders 
      });
    }

    const weights = await getWeights();
    
    // Clear existing customers and save new ones
    await clearCustomers();
    await saveCustomers(parsed.data, weights);

    // Invalidate global insights
    cachedGlobalInsights = null;

    res.json({ 
      message: 'CSV uploaded and data imported successfully.', 
      count: parsed.data.length 
    });
  } catch (error) {
    console.error('Error handling CSV upload:', error);
    res.status(500).json({ error: 'Internal server error processing dataset.' });
  }
});

// 7. Load Mock Dataset (200-500 customers)
app.post('/api/load-mock', async (req, res) => {
  try {
    const count = req.body.count || 250;
    const mockCustomers = generateMockCustomers(count);
    const weights = await getWeights();

    await clearCustomers();
    await saveCustomers(mockCustomers, weights);

    cachedGlobalInsights = null;

    res.json({ 
      message: `Loaded ${count} realistic mock customers.`, 
      count: mockCustomers.length 
    });
  } catch (error) {
    console.error('Error loading mock dataset:', error);
    res.status(500).json({ error: 'Failed to populate mock database.' });
  }
});

// 8. Generate Per-Customer Recommendation
app.post('/api/customers/:id/recommendation', async (req, res) => {
  try {
    const { id } = req.params;
    const weights = await getWeights();
    const customer = await getCustomerById(id, weights);

    if (!customer) {
      return res.status(404).json({ error: 'Customer not found.' });
    }

    // Call Claude
    const recommendation = await getCustomerRecommendation(customer);
    
    // Save generated recommendation in the database
    await updateCustomerCRM(id, { ai_recommendation: recommendation });

    res.json({ customer_id: id, recommendation });
  } catch (error) {
    console.error('Error generating recommendation:', error);
    res.status(500).json({ error: 'Failed to generate AI recommendation.' });
  }
});

// 9. Generate Global AI Insights
app.get('/api/insights', async (req, res) => {
  try {
    if (cachedGlobalInsights) {
      return res.json({ insights: cachedGlobalInsights });
    }

    const weights = await getWeights();
    const stats = await getDashboardStats(weights);

    if (stats.totalCustomers === 0) {
      return res.json({ insights: 'No customers available in the database to analyze. Please upload a dataset or load the mock dataset first.' });
    }

    // Call Claude
    const insightsText = await getGlobalInsights(stats);
    cachedGlobalInsights = insightsText;

    res.json({ insights: insightsText });
  } catch (error) {
    console.error('Error generating global insights:', error);
    res.status(500).json({ error: 'Failed to generate AI insights.' });
  }
});

// Regenerate insights (force re-call to Claude API)
app.post('/api/insights/regenerate', async (req, res) => {
  try {
    const weights = await getWeights();
    const stats = await getDashboardStats(weights);

    if (stats.totalCustomers === 0) {
      return res.status(400).json({ error: 'No customers available in the database to analyze.' });
    }

    const insightsText = await getGlobalInsights(stats);
    cachedGlobalInsights = insightsText;

    res.json({ insights: insightsText });
  } catch (error) {
    console.error('Error regenerating global insights:', error);
    res.status(500).json({ error: 'Failed to regenerate AI insights.' });
  }
});

// Serve frontend static assets in production
const frontendDist = join(__dirname, '../frontend/dist');
if (fs.existsSync(frontendDist)) {
  app.use(express.static(frontendDist));
  app.get('*', (req, res) => {
    res.sendFile(join(frontendDist, 'index.html'));
  });
}

// Start Server
app.listen(port, () => {
  console.log(`Server listening on port ${port}`);
});
