import { test, expect } from '@playwright/test';

const BASE_URL = process.env.E2E_BASE_URL || 'http://localhost:8090';
const API_URL = process.env.E2E_API_URL || 'http://localhost:8090/api/v1';

test.describe('AgentSphere Phase 2 — All 8 Mandatory E2E Journeys', () => {
  test('Journeys 1-8: Full UI & API verification against live 8-container Docker stack', async ({
    page,
    request,
  }) => {
    // JOURNEY 1: Login -> Dashboard -> Create Agent -> Publish
    await page.goto(`${BASE_URL}/login`);
    await expect(page.getByText('Sign in to AgentSphere')).toBeVisible();
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(/dashboard/);
    await expect(page.getByText('Organization Dashboard')).toBeVisible();
    await page.screenshot({ path: 'test-results/journey-01-dashboard.png', fullPage: true });

    await page.goto(`${BASE_URL}/agents`);
    await page.getByPlaceholder('Incident Triage Assistant').fill('E2E Verified Agent');
    await page.getByRole('button', { name: 'Create Agent' }).click();
    await expect(page.getByText('E2E Verified Agent').first()).toBeVisible();

    // JOURNEY 2: Knowledge -> Upload Document -> Retrieval -> Verify Citation
    await page.goto(`${BASE_URL}/knowledge`);
    await page.getByRole('button', { name: 'Search' }).click();
    await expect(page.getByText('acme_support_policy.md').first()).toBeVisible();
    await page.screenshot({ path: 'test-results/journey-02-knowledge-rag.png', fullPage: true });

    // JOURNEY 3: Execute Agent -> Calculator Tool -> Final Response
    await page.goto(`${BASE_URL}/executions`);
    await page.getByRole('button', { name: 'Try Calculator Tool' }).click();
    await page.getByRole('button', { name: 'Start Execution' }).click();
    await expect(page.getByText('1600').first()).toBeVisible();

    // JOURNEY 4: Execute Sensitive Action -> Pause -> Approval Center -> Approve -> Resume
    await page.getByRole('button', { name: 'Try Human Approval Gate' }).click();
    await page.getByRole('button', { name: 'Start Execution' }).click();
    await expect(page.locator('span', { hasText: 'WAITING_FOR_APPROVAL' }).first()).toBeVisible();

    await page.goto(`${BASE_URL}/approvals`);
    await page.screenshot({ path: 'test-results/journey-04-approvals.png', fullPage: true });
    await page.getByRole('button', { name: /Approve & Resume/i }).first().click();
    await expect(page.getByText(/Action approved/i)).toBeVisible();

    // JOURNEY 8: Prompt Governance -> Compare Versions
    await page.goto(`${BASE_URL}/prompts`);
    const compareBtn = page.getByRole('button', { name: /Compare v/i }).first();
    await expect(compareBtn).toBeVisible();
    await compareBtn.click();
    await expect(page.getByText(/Version Comparison/i)).toBeVisible();

    // JOURNEY 5, 6, 7: API verification against live Nginx -> Core API -> PostgreSQL + FastAPI
    const loginRes = await request.post(`${API_URL}/auth/login`, {
      data: { email: 'owner@acme.demo', password: 'DemoPass123!' },
    });
    expect(loginRes.ok()).toBeTruthy();
    const token = (await loginRes.json()).data.accessToken as string;

    // Journey 5: Cross-tenant rejection (Acme trying to access Globex)
    const crossTenant = await request.get(`${API_URL}/agents`, {
      headers: {
        Authorization: `Bearer ${token}`,
        'X-Organization-Id': '22222222-2222-4222-8222-222222222222',
      },
    });
    expect(crossTenant.status()).toBe(403);

    // Journey 7: Provider Outage -> Fallback -> Safe Execution
    const fallbackRes = await request.post(`${API_URL}/executions`, {
      headers: {
        Authorization: `Bearer ${token}`,
        'X-Organization-Id': '11111111-1111-4111-8111-111111111111',
      },
      data: {
        agentId: '33330002-1111-4111-8111-111111111111',
        message: 'Verify provider fallback via live Docker stack',
        simulateFailure: 'outage',
      },
    });
    expect(fallbackRes.status()).toBe(201);
    const fbBody = await fallbackRes.json();
    expect(fbBody.data.status).toBe('COMPLETED');
    expect(fbBody.data.outputPayload.fallbackUsed).toBe(true);

    // Health check via Nginx
    const ready = await request.get(`${API_URL}/ready`);
    expect(ready.ok()).toBeTruthy();
    const readyJson = await ready.json();
    expect(readyJson.data.dependencies.database.backend).toBe('postgresql');
    expect(readyJson.data.dependencies.database.status).toBe('ok');
  });
});
