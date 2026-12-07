import http from 'http';

function request(path, method = 'GET', body = null, token = null) {
  return new Promise((resolve, reject) => {
    const postData = body ? JSON.stringify(body) : null;
    const headers = {
      'Content-Type': 'application/json',
      ...(postData ? { 'Content-Length': Buffer.byteLength(postData) } : {}),
      ...(token ? { 'Authorization': `Bearer ${token}` } : {})
    };

    const req = http.request({
      hostname: 'localhost',
      port: 4000,
      path,
      method,
      headers
    }, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode, body: JSON.parse(data) });
        } catch {
          resolve({ status: res.statusCode, text: data });
        }
      });
    });

    req.on('error', reject);
    if (postData) req.write(postData);
    req.end();
  });
}

async function runTests() {
  console.log('Testing Auth & Profile API Endpoints...\n');
  let passed = 0;
  let total = 0;
  function assert(desc, condition) {
    total++;
    if (condition) {
      console.log(`✅ [PASS] ${desc}`);
      passed++;
    } else {
      console.error(`❌ [FAIL] ${desc}`);
    }
  }

  const testEmail = `candidate_${Date.now()}@example.com`;
  const testPassword = 'SecurePassword123!';

  // 1. Validation error on short password
  const shortPassRes = await request('/api/auth/register', 'POST', {
    email: testEmail,
    password: '123'
  });
  assert('Register rejects password shorter than 6 characters (400)', shortPassRes.status === 400);

  // 2. Successful Registration
  const regRes = await request('/api/auth/register', 'POST', {
    email: testEmail,
    password: testPassword,
    name: 'Taylor Swift, RMT Candidate',
    targetExamDate: '2026-11-20',
    pathway: 'CMTNB Qualifying Exam (MCQ & OSCE)',
    school: 'Atlantic College of Massage Therapy',
    notes: 'Focus on Cranial nerves and Cervical spine tests',
    rememberMe: true
  });
  assert('Register returns status 201', regRes.status === 201);
  assert('Register returns user object without passwordHash', regRes.body?.user?.email === testEmail && !regRes.body?.user?.passwordHash);
  assert('Register returns user profile info', regRes.body?.user?.profile?.name === 'Taylor Swift, RMT Candidate' && regRes.body?.user?.profile?.school === 'Atlantic College of Massage Therapy');
  assert('Register returns auth token', typeof regRes.body?.token === 'string' && regRes.body?.token.length > 20);

  const token = regRes.body?.token;
  const userId = regRes.body?.user?.id;

  // 3. Duplicate email rejection
  const dupRes = await request('/api/auth/register', 'POST', {
    email: testEmail,
    password: testPassword
  });
  assert('Duplicate email registration returns 400', dupRes.status === 400);

  // 4. Authenticated /api/auth/me
  const meRes = await request('/api/auth/me', 'GET', null, token);
  assert('GET /api/auth/me with token returns status 200', meRes.status === 200);
  assert('GET /api/auth/me returns current user profile', meRes.body?.user?.id === userId && meRes.body?.user?.profile?.name === 'Taylor Swift, RMT Candidate');

  // 5. Unauthenticated /api/auth/me fails
  const noAuthRes = await request('/api/auth/me', 'GET');
  assert('GET /api/auth/me without token returns 401', noAuthRes.status === 401);

  // 6. Update Profile
  const updateRes = await request('/api/auth/profile', 'PUT', {
    name: 'Taylor Swift, Registered Massage Therapist',
    notes: 'Mastered SITS muscles and Magee orthopedic tests',
    targetExamDate: '2026-12-01'
  }, token);
  assert('PUT /api/auth/profile returns status 200', updateRes.status === 200);
  assert('PUT /api/auth/profile returns updated name and notes', updateRes.body?.user?.profile?.name === 'Taylor Swift, Registered Massage Therapist' && updateRes.body?.user?.profile?.notes.includes('Mastered SITS'));

  // 7. Login with valid credentials
  const loginRes = await request('/api/auth/login', 'POST', {
    email: testEmail,
    password: testPassword,
    rememberMe: true
  });
  assert('POST /api/auth/login returns status 200', loginRes.status === 200);
  assert('Login returns fresh token and updated profile', typeof loginRes.body?.token === 'string' && loginRes.body?.user?.profile?.name === 'Taylor Swift, Registered Massage Therapist');

  // 8. Login with wrong password
  const badLoginRes = await request('/api/auth/login', 'POST', {
    email: testEmail,
    password: 'WrongPassword!'
  });
  assert('POST /api/auth/login with wrong password returns 401', badLoginRes.status === 401);

  // 9. Logout
  const logoutRes = await request('/api/auth/logout', 'POST', null, loginRes.body?.token);
  assert('POST /api/auth/logout returns status 200', logoutRes.status === 200);

  // Verify logged out token no longer works
  const meAfterLogout = await request('/api/auth/me', 'GET', null, loginRes.body?.token);
  assert('Token after logout is unauthorized (401)', meAfterLogout.status === 401);

  // Clean up test user in db.json
  const fs = await import('fs');
  const path = await import('path');
  const dbPath = path.resolve('server/db.json');
  const d = JSON.parse(fs.readFileSync(dbPath, 'utf8'));
  d.users = d.users.filter(u => u.email !== testEmail);
  d.tokens = {};
  fs.writeFileSync(dbPath, JSON.stringify(d, null, 1));
  console.log('\nCleaned up test user from db.json.');

  console.log(`\nResults: ${passed} / ${total} Auth & Profile tests passed.`);
  process.exit(passed === total ? 0 : 1);
}

runTests().catch(err => {
  console.error('Test failed with error:', err);
  process.exit(1);
});

