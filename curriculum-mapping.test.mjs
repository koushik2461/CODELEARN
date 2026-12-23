import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { createMapping, extractFrontendData, plannedUuid, projectRoot, validateMapping } from '../tools/prepare-curriculum-import.mjs';

function sourceData() {
  return extractFrontendData(fs.readFileSync(`${projectRoot}/script.js`, 'utf8'));
}

test('curriculum mapping preserves exactly 18 modules and all 80 topic placements', () => {
  const data = sourceData(), mapping = createMapping(data), report = validateMapping(data, mapping);
  assert.equal(report.sourceModuleCount, 18);
  assert.equal(report.sourceTopicPlacementCount, 80);
  assert.equal(report.mappedModuleCount, 18);
  assert.equal(report.mappedLessonCount, 80);
  assert.equal(report.errors.length, 0);
});

test('stable legacy keys are parent-scoped and do not collapse repeated Header files topics', () => {
  const data = sourceData(), mapping = createMapping(data);
  const moduleStructure = mapping.modules.find(module => module.sourceTitle === 'Program Structure and Output');
  const moduleOrganization = mapping.modules.find(module => module.sourceTitle === 'Scope and Program Organization');
  const first = moduleStructure.lessons.find(lesson => lesson.sourceTopicTitle === 'Header files');
  const second = moduleOrganization.lessons.find(lesson => lesson.sourceTopicTitle === 'Header files');
  assert.equal(first.legacyKey, second.legacyKey);
  assert.notEqual(moduleStructure.legacyKey, moduleOrganization.legacyKey);
  assert.notEqual(`${moduleStructure.legacyKey}/${first.legacyKey}`, `${moduleOrganization.legacyKey}/${second.legacyKey}`);
  assert.equal(second.sourceRecordKey, 'Header files (Program Organization)');
  for (const locale of ['en', 'te', 'hi']) {
    const original = data.lessonContent[locale]['Header files'];
    const organization = data.lessonContent[locale]['Header files (Program Organization)'];
    assert.ok(organization, `Missing Program Organization Header files content for ${locale}`);
    assert.notEqual(organization, original, `Header files records share an object in ${locale}`);
    assert.match(organization.intro, /header|హెడర్|हेडर/i);
    assert.notEqual(second.plannedUuid, first.plannedUuid);
  }
});

test('all locale labels remain snapshotted under the canonical record mapping', () => {
  const data = sourceData(), mapping = createMapping(data), report = validateMapping(data, mapping);
  assert.deepEqual(report.localeCoverage, ['en', 'te', 'hi']);
  assert.equal(report.lessonsWithAllLocaleContent, 80);
  assert.ok(mapping.modules.every(module => ['en', 'te', 'hi'].every(locale => module.translations[locale]?.title && module.translations[locale]?.description)));
  assert.ok(mapping.modules.every(module => module.lessons.every(lesson => ['en', 'te', 'hi'].every(locale => lesson.translations[locale]?.title))));
  assert.ok(report.questionCountByLocale.en === report.questionCountByLocale.te && report.questionCountByLocale.te === report.questionCountByLocale.hi);
});

test('all 80 lessons have complete locale records and six-level question coverage', () => {
  const data = sourceData(), mapping = createMapping(data), report = validateMapping(data, mapping);
  assert.equal(report.mappedQuestionCount, 1920);
  assert.deepEqual([report.lessonsWithAllSixLevels, report.mappedLessonCount], [80, 80]);
  assert.equal(report.databaseUuidCount, 0);
  assert.equal(report.plannedUuidCount, 2499);
  assert.equal(report.unresolvedDatabaseUuidCount, 2499);
  assert.equal(report.ready, false);
  assert.deepEqual(report.lessonCoverageGaps, []);
  assert.deepEqual(report.questionCountByLocale, { en: 1920, te: 1920, hi: 1920 });
  assert.equal(report.questionTranslationLinksValidated, 5760);
  assert.equal(report.errors.length, 0);
  assert.equal(report.warnings.length, 1);
  assert.match(report.warnings[0], /database UUIDs remain unassigned/);
  assert.ok(mapping.modules.every(module => module.databaseId === null && module.lessons.every(lesson => lesson.databaseId === null && lesson.levels.every(level => level.databaseId === null) && lesson.questions.every(question => question.databaseId === null))));
  assert.ok(mapping.modules.every(module => module.lessons.every(lesson => lesson.questions.length === 24)), 'every mapped lesson must have exactly 24 questions');
});

const originalFiveHashes = {
  Variables: {
    en: '56663b372c614929f58977827795014997fda3f2400a3cb6302e525a1887b10d',
    te: '28c65fee404c1ca7c8e3f99537ca5e6a87ca5abe8366c0e3f227f9a4ed1c570a',
    hi: '391f44ae61ccc3fb12499e0701b48c31a856be02a8a4a04e9c2bf573d770bda6'
  },
  DataTypes: {
    en: '0eea3571d9dc2800e7efb1153f4f86f1c896b8b2ba00bbc6f0e47576d8eb5fc5',
    te: '7a7dfeb2c1c84e8f660a9d8ce8e3a6b574b8d576987e066585fb6cf2ed568e3e',
    hi: 'b8c2fcd90754e4871603076cc2ee1cbe0b82cc84aa5fb64164df9d58cf87cd12'
  }
};

test('Variables and Data Types contain 24 translated questions across six progressive levels', () => {
  const data = sourceData();
  for (const key of ['Variables', 'DataTypes']) {
    for (const locale of ['en', 'te', 'hi']) {
      const questions = data.lessonContent[locale][key].practice;
      assert.equal(questions.length, 24, `${key} ${locale} question count`);
      const hash = crypto.createHash('sha256').update(JSON.stringify(questions.slice(0, 5))).digest('hex');
      assert.equal(hash, originalFiveHashes[key][locale], `${key} original five changed for ${locale}`);
      const labels = data.laterPracticeText[locale].levels;
      const perLevel = Array(6).fill(0);
      const questionIdentities = new Set();
      for (const question of questions) {
        assert.ok(question[0] && question[1] && question[4] && question[5], `${key} ${locale} has missing translated question fields`);
        assert.equal(question[2].length, 3, `${key} ${locale} question should have three answer choices`);
        assert.ok(Number.isInteger(question[3]) && question[2][question[3]], `${key} ${locale} has invalid correct answer index`);
        let level = labels.indexOf(question[0]);
        if (level < 0 && questions.indexOf(question) < 5) level = [0, 0, 4, 4, 5][questions.indexOf(question)];
        assert.ok(level >= 0 && level < 6, `${key} ${locale} has unknown level ${question[0]}`);
        perLevel[level] += 1;
        const identity = JSON.stringify([question[1], question[2]]);
        assert.ok(!questionIdentities.has(identity), `${key} ${locale} contains a duplicate question`);
        questionIdentities.add(identity);
      }
      assert.deepEqual(perLevel, [5, 3, 3, 3, 5, 5], `${key} ${locale} level distribution`);
    }
    for (let i = 0; i < 24; i += 1) {
      const levelLabels = ['en', 'te', 'hi'].map(locale => data.lessonContent[locale][key].practice[i][0]);
      const answerIndices = ['en', 'te', 'hi'].map(locale => data.lessonContent[locale][key].practice[i][3]);
      assert.equal(new Set(answerIndices).size, 1, `${key} question ${i + 1} has mismatched correct-option positions`);
      const levelIndices = levelLabels.map((label, localeIndex) => {
        const locale = ['en', 'te', 'hi'][localeIndex];
        const index = data.laterPracticeText[locale].levels.indexOf(label);
        return index >= 0 ? index : i < 5 ? [0, 0, 4, 4, 5][i] : -1;
      });
      assert.equal(new Set(levelIndices).size, 1, `${key} question ${i + 1} has mismatched translated difficulty`);
    }
  }
});

test('gap mapping appends only missing questions and preserves IDs for existing question records', () => {
  const data = sourceData(), mapping = JSON.parse(fs.readFileSync(`${projectRoot}/backend/curriculum/curriculum-map.json`, 'utf8'));
  const expected = createMapping(data);
  const targets = new Set(['c-module-variables-and-data-types/lesson-variables', 'c-module-variables-and-data-types/lesson-data-types', 'c-module-scope-and-program-organization/lesson-header-files']);
  let total = 0;
  for (const module of mapping.modules) for (const lesson of module.lessons) {
    const pathKey = `${module.legacyKey}/${lesson.legacyKey}`;
    const expectedLesson = expected.modules.find(item => item.legacyKey === module.legacyKey).lessons.find(item => item.legacyKey === lesson.legacyKey);
    const known = new Map(lesson.questions.map(question => [question.legacyKey, question]));
    assert.equal(known.size, lesson.questions.length, `duplicate question mappings in ${pathKey}`);
    for (const question of lesson.questions) {
      const current = expectedLesson.questions.find(item => item.legacyKey === question.legacyKey);
      assert.ok(current, `stale mapped question in ${pathKey}`);
      assert.equal(question.plannedUuid, current.plannedUuid, `planned question UUID changed in ${pathKey}`);
      assert.deepEqual(question.translationFingerprints, current.translationFingerprints, `translation association changed in ${pathKey}`);
    }
    const missing = expectedLesson.questions.filter(question => !known.has(question.legacyKey));
    assert.equal(missing.length, 0, `missing question mappings in ${pathKey}`);
    if (targets.has(pathKey)) {
      const originalCount = pathKey.endsWith('/lesson-header-files') ? 0 : 5;
      total += lesson.questions.length - originalCount;
    }
    assert.equal(lesson.questions.length, expectedLesson.questions.length, `question mapping count differs in ${pathKey}`);
  }
  assert.equal(total, 62);
});

test('planned UUIDs are deterministic, valid version-5 UUIDs and do not use array order', () => {
  const first = plannedUuid('lesson:c-programming/c-module-loops/lesson-for-loops');
  const second = plannedUuid('lesson:c-programming/c-module-loops/lesson-for-loops');
  const differentParent = plannedUuid('lesson:c-programming/c-module-functions/lesson-for-loops');
  assert.equal(first, second);
  assert.notEqual(first, differentParent);
  assert.match(first, /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
});

test('planned UUID registry contains no duplicate course/module/lesson/level/question IDs', () => {
  const mapping = createMapping(sourceData());
  const ids = [mapping.course.plannedUuid, ...mapping.modules.flatMap(module => [module.plannedUuid, ...module.lessons.flatMap(lesson => [lesson.plannedUuid, ...lesson.levels.map(level => level.plannedUuid), ...lesson.questions.map(question => question.plannedUuid)])])];
  assert.equal(ids.length, 2499);
  assert.equal(new Set(ids).size, ids.length);
});

test('duplicate lesson keys and broken module relationships fail validation', () => {
  const data = sourceData(), mapping = createMapping(data);
  mapping.modules[0].lessons[1].legacyKey = mapping.modules[0].lessons[0].legacyKey;
  mapping.modules[1].lessons[0].sourceTopicTitle = 'not a topic in this module';
  const report = validateMapping(data, mapping);
  assert.ok(report.errors.some(error => /Duplicate lesson legacy key/.test(error)));
  assert.ok(report.errors.some(error => /Orphan lesson mapping/.test(error)));
  assert.ok(report.errors.some(error => /Mapped en lesson title is missing or mismatched/.test(error)));
});

test('changed question translation order is rejected instead of silently attaching text to another question', () => {
  const data = sourceData(), mapping = createMapping(data);
  const sourceLocaleBank = data.lessonContent.te['What is C?'].practice;
  [sourceLocaleBank[0], sourceLocaleBank[1]] = [sourceLocaleBank[1], sourceLocaleBank[0]];
  const report = validateMapping(data, mapping);
  assert.ok(report.errors.some(error => /Question translation association changed/.test(error)));
});

test('migration schema supports the required parent-scoped legacy keys and relationships', () => {
  const migration = fs.readFileSync(`${projectRoot}/backend/sql/migrations/001_initial_backend.sql`, 'utf8');
  assert.match(migration, /unique\(course_id, legacy_key\)/i);
  assert.match(migration, /unique\(module_id, legacy_key\)/i);
  assert.match(migration, /references public\.lesson_levels\(id\)/i);
});

test('tool refuses database import mode and performs no import', () => {
  const tool = path.join(projectRoot, 'backend/tools/prepare-curriculum-import.mjs');
  const result = spawnSync(process.execPath, [tool, '--apply'], { cwd: projectRoot, encoding: 'utf8' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Importing is disabled/);
});

test('dry-run prints its validation report and signals that importing is not ready', () => {
  const tool = path.join(projectRoot, 'backend/tools/prepare-curriculum-import.mjs');
  const result = spawnSync(process.execPath, [tool, '--dry-run'], { cwd: projectRoot, encoding: 'utf8' });
  const repeat = spawnSync(process.execPath, [tool, '--dry-run'], { cwd: projectRoot, encoding: 'utf8' });
  assert.equal(result.status, 2);
  assert.equal(repeat.status, 2);
  const report = JSON.parse(result.stdout);
  assert.deepEqual(JSON.parse(repeat.stdout), report, 'identical source should produce a deterministic dry-run');
  assert.equal(report.importExecuted, false);
  assert.equal(report.sourceModuleCount, 18);
  assert.equal(report.sourceTopicPlacementCount, 80);
  assert.equal(report.mappedQuestionCount, 1920);
  assert.equal(report.databaseUuidLinkedLessonCount, 0);
  assert.equal(report.ready, false);
});
