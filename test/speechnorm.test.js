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
import { applyLexicon, DEFAULT_LEXICON } from '../public/speechnorm.js';
import { openDb } from '../server/db.js';
import * as TEAM from '../server/team.js';
test('قاموس النطق الشامي: يطابق الكلمة كاملة مع الحركات والسوابق، ولا يمس الكلمات الأخرى، والإدارة تعدّله', () => {
  assert.equal(applyLexicon('هلّق وبدك شي؟ قلي', DEFAULT_LEXICON), 'هَلَّأ وبِدَّك شي؟ أُلِّي');
  assert.equal(applyLexicon('عمر وعمل والقديم', DEFAULT_LEXICON), 'عمر وعمل والقديم');
  const db = openDb(); db.prepare("INSERT INTO users (id,name,role) VALUES (12,'ops','ops'),(21,'u','user')").run();
  const ops = db.prepare('SELECT * FROM users WHERE id=12').get(), u = db.prepare('SELECT * FROM users WHERE id=21').get();
  assert.ok(TEAM.lexicon(db).length >= 30);
  assert.throws(() => TEAM.saveWord(db, u, { word: 'قعد', say: 'أَعَد' }, 1), (e) => e.code === 'FORBIDDEN');
  TEAM.saveWord(db, ops, { word: 'قعد', say: 'أَعَد' }, 1); TEAM.saveWord(db, ops, { word: 'قعد', say: 'أْعُد' }, 2);
  const L = TEAM.lexicon(db); assert.equal(L.find((w) => w.word === 'قعد').say, 'أْعُد');
  assert.equal(applyLexicon('بدو يقعد، قعد', L), 'بِدّو يقعد، أْعُد');
  TEAM.deleteWord(db, ops, L.find((w) => w.word === 'قعد').id, 3); assert.ok(!TEAM.lexicon(db).some((w) => w.word === 'قعد'));
  TEAM.deleteWord(db, ops, TEAM.lexicon(db)[0].id, 4); assert.equal(TEAM.lexicon(db).length, DEFAULT_LEXICON.length - 1); // لا يعيد البذرة بعد الحذف
});
