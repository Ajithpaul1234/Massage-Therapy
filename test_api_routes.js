import http from 'http';

function request(path, method = 'GET', body = null) {
  return new Promise((resolve, reject) => {
    const postData = body ? JSON.stringify(body) : null;
    const options = {
      hostname: 'localhost',
      port: 4000,
      path,
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(postData ? { 'Content-Length': Buffer.byteLength(postData) } : {})
      }
    };

    const req = http.request(options, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try {
          const parsed = JSON.parse(data);
          resolve({ status: res.statusCode, body: parsed });
        } catch (e) {
          resolve({ status: res.statusCode, text: data });
        }
      });
    });

    req.on('error', reject);
    if (postData) req.write(postData);
    req.end();
  });
}

async function runApiTests() {
  console.log('Testing Express API Routes (http://localhost:4000)...\n');
  let passedCount = 0;
  let totalTests = 0;

  function assert(desc, condition) {
    totalTests++;
    if (condition) {
      console.log(`✅ [PASS] ${desc}`);
      passedCount++;
    } else {
      console.error(`❌ [FAIL] ${desc}`);
    }
  }

  // 1. GET /api/content
  const contentRes = await request('/api/content');
  assert('GET /api/content returns status 200', contentRes.status === 200);
  assert('GET /api/content has all 9 categories', (
    contentRes.body &&
    contentRes.body.skeleton &&
    contentRes.body.muscles_upper &&
    contentRes.body.muscles_lower &&
    contentRes.body.joints &&
    contentRes.body.nerves &&
    contentRes.body.techniques &&
    contentRes.body.conditions &&
    contentRes.body.tests &&
    contentRes.body.exercises
  ));
  const totalItems = Object.values(contentRes.body).reduce((sum, arr) => sum + arr.length, 0);
  assert(`GET /api/content contains all 304 items (found ${totalItems})`, totalItems === 304);

  // 2. GET /api/plans
  const plansRes = await request('/api/plans');
  assert('GET /api/plans returns status 200 and array', plansRes.status === 200 && Array.isArray(plansRes.body));

  // 3. POST /api/plans
  const createPlanRes = await request('/api/plans', 'POST', { name: 'Automated Route Test Plan' });
  assert('POST /api/plans returns 200 and creates plan', createPlanRes.status === 200 && createPlanRes.body?.id);
  const testPlanId = createPlanRes.body?.id;
  assert('Created plan has correct name', createPlanRes.body?.name === 'Automated Route Test Plan');

  // 4. PUT /api/plans/:id
  const updatedPlan = {
    ...createPlanRes.body,
    name: 'Automated Route Test Plan Updated',
    sessions: [
      {
        id: 'sess-test-1',
        name: 'Test Session',
        type: 'skeleton',
        items: ['sk-occiput'],
        progress: { 'sk-occiput': 'confident' }
      }
    ]
  };
  const updatePlanRes = await request(`/api/plans/${testPlanId}`, 'PUT', updatedPlan);
  assert('PUT /api/plans/:id returns status 200 { ok: true }', updatePlanRes.status === 200 && updatePlanRes.body?.ok === true);

  // Verify persistence of update
  const getUpdatedPlan = await request('/api/plans');
  const found = getUpdatedPlan.body.find(p => p.id === testPlanId);
  assert('Plan update persisted in DB', found && found.name === 'Automated Route Test Plan Updated' && found.sessions.length === 1);

  // 5. DELETE /api/plans/:id
  const deletePlanRes = await request(`/api/plans/${testPlanId}`, 'DELETE');
  assert('DELETE /api/plans/:id returns status 200 { ok: true }', deletePlanRes.status === 200 && deletePlanRes.body?.ok === true);

  const getAfterDelete = await request('/api/plans');
  const stillFound = getAfterDelete.body.some(p => p.id === testPlanId);
  assert('Deleted plan is no longer present in plans', !stillFound);

  // 6. GET /api/images
  const getImagesRes = await request('/api/images');
  assert('GET /api/images returns status 200 and object', getImagesRes.status === 200 && typeof getImagesRes.body === 'object');

  // 7. PUT /api/images/:itemId
  const testImageId = 'test-item-image';
  const saveImageRes = await request(`/api/images/${testImageId}`, 'PUT', {
    src: 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIxMCIgaGVpZ2h0PSIxMCI+PC9zdmc+',
    credit: 'Test Image License CC0'
  });
  assert('PUT /api/images/:itemId returns 200 { ok: true }', saveImageRes.status === 200 && saveImageRes.body?.ok === true);

  const verifyImages = await request('/api/images');
  assert('Uploaded image persisted in DB with credit', verifyImages.body[testImageId]?.credit === 'Test Image License CC0');

  // 8. DELETE /api/images/:itemId
  const deleteImageRes = await request(`/api/images/${testImageId}`, 'DELETE');
  assert('DELETE /api/images/:itemId returns 200 { ok: true }', deleteImageRes.status === 200 && deleteImageRes.body?.ok === true);

  const verifyDeletedImage = await request('/api/images');
  assert('Deleted image is removed from DB', !verifyDeletedImage.body[testImageId]);

  console.log(`\nResults: ${passedCount} / ${totalTests} API tests passed.`);
  process.exit(passedCount === totalTests ? 0 : 1);
}

runApiTests().catch(err => {
  console.error('API test run exception:', err);
  process.exit(1);
});

