import { test } from 'node:test';
import assert from 'node:assert/strict';
import { speechText } from '../public/speechnorm.js';
test('النطق الطبيعي: الألقاب والوحدات والقوائم والرموز', () => {
  assert.equal(speechText('معك د. أحمد الوردي'), 'معك الدكتور أحمد الوردي');
  assert.equal(speechText('يا د. أحمد'), 'يا دكتور أحمد');
  assert.equal(speechText('م. خالد'), 'المهندس خالد');
  assert.equal(speechText('0.2 ملغ/كغ'), '0.2 ميلي غرام لكل كيلو');
  assert.equal(speechText('1. اعزلها\n2. اسقها'), 'أولًا، اعزلها، ثانيًا، اسقها');
  assert.equal(speechText('بروتين 16-18% 🐑 #/pharmacy'), 'بروتين 16 إلى 18 بالمية');
  assert.equal(speechText('8 $ أو 120,000 ل.س'), '8 دولار أو 120,000 ليرة سورية');
  assert.equal(speechText('30 م3 و 5 مل'), '30 متر مكعب و 5 ميلي');
});
