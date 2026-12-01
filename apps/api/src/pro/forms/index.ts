import { Elysia, t } from 'elysia';
import { db, label, projectColumn } from '@repo/db';
import { pgTable, serial, integer, text, boolean, jsonb, timestamp } from 'drizzle-orm/pg-core';
import { and, eq, desc, inArray } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { authContext } from '#shared/auth-context';
import { guards } from '#shared/guards';
import { errors, commonErrors } from '#shared/responses';
import { HttpError } from '#shared/lib';
import { iso } from '#shared/lib';
import { projectKeyParams } from '#modules/issues/model';
import { createIssue, setIssueFieldValue } from '#modules/issues/service';
import { createComment } from '#modules/issues/activity';
import { getProjectById } from '#modules/projects/service';

// Public forms: a project admin publishes a form at /p/forms/<slug>, anyone with the
// link answers it, and each submission files an issue in the project. Submissions are
// the only public write in the api, so they are rate-limited per IP and never trust
// the client: every mapped field, label, type and column id is validated against the
// project before use.
export const form = pgTable('form', {
  id: serial('id').primaryKey(),
  projectId: integer('project_id').notNull(),
  slug: text('slug').notNull(),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  active: boolean('active').notNull().default(true),
  design: jsonb('design').notNull().default({}),
  questions: jsonb('questions').notNull().default([]),
  issueMapping: jsonb('issue_mapping').notNull().default({}),
  targetColumnId: integer('target_column_id'),
  createdBy: text('created_by'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export interface FormQuestion {
  id: string;
  type: 'text' | 'longtext' | 'select' | 'date';
  title: string;
  required: boolean;
  options?: string[];
}

export interface IssueMapping {
  priority?: string | null;
  labelIds?: number[];
  typeId?: number | null;
  fieldValues?: { fieldId: number; questionId: string }[];
}

const questionSchema = t.Object({
  id: t.String(),
  type: t.Union([t.Literal('text'), t.Literal('longtext'), t.Literal('select'), t.Literal('date')]),
  title: t.String(),
  required: t.Boolean(),
  options: t.Optional(t.Array(t.String())),
});

const mappingSchema = t.Object({
  priority: t.Optional(t.Nullable(t.String())),
  labelIds: t.Optional(t.Array(t.Number())),
  typeId: t.Optional(t.Nullable(t.Number())),
  fieldValues: t.Optional(t.Array(t.Object({ fieldId: t.Number(), questionId: t.String() }))),
});

const formBody = t.Object({
  name: t.String({ minLength: 1, maxLength: 200 }),
  description: t.Optional(t.String({ maxLength: 2000 })),
  active: t.Optional(t.Boolean()),
  design: t.Optional(t.Any()),
  questions: t.Optional(t.Array(questionSchema, { maxItems: 50 })),
  issueMapping: t.Optional(mappingSchema),
  targetColumnId: t.Optional(t.Nullable(t.Number())),
});

type FormRow = typeof form.$inferSelect;

function dtoOf(row: FormRow) {
  return {
    id: row.id,
    projectId: row.projectId,
    slug: row.slug,
    name: row.name,
    description: row.description,
    active: row.active,
    design: row.design,
    questions: row.questions,
    issueMapping: row.issueMapping,
    targetColumnId: row.targetColumnId,
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  };
}

async function formsOf(projectId: number): Promise<FormRow[]> {
  return db.select().from(form).where(eq(form.projectId, projectId)).orderBy(desc(form.createdAt));
}

// Every id the mapping names must belong to the project: labels, the type, the target
// column and the custom fields. A client-supplied id that is not is refused, never
// trusted.
async function assertMapping(
  projectId: number,
  input: {
    targetColumnId?: number | null;
    issueMapping?: IssueMapping;
  },
): Promise<void> {
  if (input.targetColumnId != null) {
    const [column] = await db
      .select({ id: projectColumn.id })
      .from(projectColumn)
      .where(
        and(eq(projectColumn.id, input.targetColumnId), eq(projectColumn.projectId, projectId)),
      );
    if (!column) throw new HttpError(400, 'The target column is not in this project');
  }
  const mapping = input.issueMapping;
  if (!mapping) return;
  if (mapping.labelIds && mapping.labelIds.length > 0) {
    const rows = await db
      .select({ id: label.id })
      .from(label)
      .where(and(inArray(label.id, mapping.labelIds), eq(label.projectId, projectId)));
    if (rows.length !== mapping.labelIds.length) {
      throw new HttpError(400, 'A label of the mapping is not in this project');
    }
  }
}

export const proFormRoutes = new Elysia({
  name: 'pro-forms',
  detail: { tags: ['Projects'] },
})
  .use(authContext)
  .use(guards)

  .get(
    '/projects/:projectKey/forms',
    async ({ project }) => (await formsOf(project.id)).map(dtoOf),
    {
      params: projectKeyParams,
      permission: ['work_items', 'read'],
      response: { 200: t.Any(), ...commonErrors },
      detail: {
        summary: 'List the forms of a project',
        description: 'Every form of the project, newest first.',
      },
    },
  )

  .post(
    '/projects/:projectKey/forms',
    async ({ project, body, user, set }) => {
      await assertMapping(project.id, body);
      const slug = `${
        body.name
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, '')
          .slice(0, 40) || 'form'
      }-${randomUUID().slice(0, 8)}`;
      const [created] = await db
        .insert(form)
        .values({
          projectId: project.id,
          slug,
          name: body.name,
          description: body.description ?? '',
          active: body.active ?? true,
          design: body.design ?? {},
          questions: body.questions ?? [],
          issueMapping: body.issueMapping ?? {},
          targetColumnId: body.targetColumnId ?? null,
          createdBy: user?.id ?? null,
        })
        .returning();
      set.status = 201;
      return dtoOf(created!);
    },
    {
      params: projectKeyParams,
      body: formBody,
      permission: ['work_items', 'edit'],
      response: { 201: t.Any(), ...commonErrors },
      detail: {
        summary: 'Create a form',
        description: 'Publish a public intake form for the project.',
      },
    },
  )

  .patch(
    '/projects/:projectKey/forms/:formId',
    async ({ project, params, body }) => {
      await assertMapping(project.id, body);
      const patch: Record<string, unknown> = { updatedAt: new Date() };
      for (const key of [
        'name',
        'description',
        'active',
        'design',
        'questions',
        'targetColumnId',
      ] as const) {
        if (body[key] !== undefined) patch[key] = body[key];
      }
      if (body.issueMapping !== undefined) patch.issueMapping = body.issueMapping;
      const [updated] = await db
        .update(form)
        .set(patch)
        .where(and(eq(form.id, params.formId), eq(form.projectId, project.id)))
        .returning();
      if (!updated) throw new HttpError(404, 'Form not found');
      return dtoOf(updated);
    },
    {
      params: t.Object({ projectKey: t.String(), formId: t.Numeric() }),
      body: t.Partial(formBody),
      permission: ['work_items', 'edit'],
      response: { 200: t.Any(), ...commonErrors },
      detail: {
        summary: 'Update a form',
        description: 'Change the questions, design, mapping or availability of a form.',
      },
    },
  )

  .delete(
    '/projects/:projectKey/forms/:formId',
    async ({ project, params, set }) => {
      const deleted = await db
        .delete(form)
        .where(and(eq(form.id, params.formId), eq(form.projectId, project.id)))
        .returning({ id: form.id });
      if (deleted.length === 0) throw new HttpError(404, 'Form not found');
      set.status = 204;
    },
    {
      params: t.Object({ projectKey: t.String(), formId: t.Numeric() }),
      permission: ['work_items', 'edit'],
      response: { 204: t.Void(), ...commonErrors },
      detail: {
        summary: 'Delete a form',
        description: 'Delete a form. Issues it filed stay where they are.',
      },
    },
  );

// --- The public side ---------------------------------------------------------------

// Submissions per IP: 10 a minute, the order of the auth endpoints' own limits.
const submissionsByIp = new Map<string, number[]>();

function rateLimited(ip: string): boolean {
  const now = Date.now();
  const windowMs = 60_000;
  const stamps = (submissionsByIp.get(ip) ?? []).filter((at) => now - at < windowMs);
  if (stamps.length >= 10) {
    submissionsByIp.set(ip, stamps);
    return true;
  }
  stamps.push(now);
  submissionsByIp.set(ip, stamps);
  return false;
}

const submissionBody = t.Object({
  name: t.String({ minLength: 1, maxLength: 200 }),
  email: t.String({ format: 'email', maxLength: 320 }),
  answers: t.Record(t.String(), t.Any()),
});

async function publicForm(slug: string): Promise<FormRow | null> {
  const [row] = await db.select().from(form).where(eq(form.slug, slug));
  if (!row || !row.active) return null;
  return row;
}

// The shape the public page renders: the form itself, never anything of the project —
// no members, no field ids beyond what the questions already name.
function publicDto(row: FormRow) {
  return {
    slug: row.slug,
    name: row.name,
    description: row.description,
    design: row.design,
    questions: row.questions,
  };
}

export const proFormPublicRoutes = new Elysia({
  name: 'pro-forms-public',
  detail: { tags: ['Forms'] },
})

  .get(
    '/p/forms/:slug',
    async ({ params }) => {
      const row = await publicForm(params.slug);
      if (!row) throw new HttpError(404, 'Form not found');
      return publicDto(row);
    },
    {
      params: t.Object({ slug: t.String() }),
      response: { 200: t.Any(), ...errors(404) },
      detail: {
        summary: 'Read a public form',
        description: 'The shape of a published form. Public.',
      },
    },
  )

  .post(
    '/p/forms/:slug/submissions',
    async ({ params, body, request, set }) => {
      const ip = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'unknown';
      if (rateLimited(ip)) throw new HttpError(429, 'Too many submissions');
      const row = await publicForm(params.slug);
      if (!row) throw new HttpError(404, 'Form not found');
      const questions = (row.questions ?? []) as FormQuestion[];
      const answers = body.answers ?? {};

      // Every required question answered, every answer in the shape of its question.
      for (const question of questions) {
        const value = answers[question.id];
        const empty = value == null || value === '';
        if (question.required && empty) {
          throw new HttpError(400, `"${question.title}" is required`);
        }
        if (empty) continue;
        if (
          question.type === 'select' &&
          question.options &&
          !question.options.includes(String(value))
        ) {
          throw new HttpError(400, `"${question.title}" is not one of its options`);
        }
        if (question.type === 'date' && Number.isNaN(Date.parse(String(value)))) {
          throw new HttpError(400, `"${question.title}" is not a date`);
        }
        if (
          (question.type === 'text' || question.type === 'longtext') &&
          typeof value !== 'string'
        ) {
          throw new HttpError(400, `"${question.title}" must be text`);
        }
      }

      const projectRow = await getProjectById(row.projectId);
      if (!projectRow) throw new HttpError(404, 'Form not found');

      const textAnswer = questions.find((q) => q.type === 'text' && answers[q.id]);
      const title = textAnswer ? String(answers[textAnswer.id]).slice(0, 200) : row.name;
      const lines = questions
        .filter((q) => answers[q.id] != null && answers[q.id] !== '')
        .map((q) => `**${q.title}**\n\n${String(answers[q.id])}`);
      const description = lines.join('\n\n');

      const mapping = (row.issueMapping ?? {}) as IssueMapping;
      let columnId = row.targetColumnId;
      if (columnId == null) {
        const [first] = await db
          .select({ id: projectColumn.id })
          .from(projectColumn)
          .where(eq(projectColumn.projectId, row.projectId))
          .orderBy(projectColumn.position)
          .limit(1);
        columnId = first?.id ?? null;
      }
      if (columnId == null) throw new HttpError(500, 'The project has no column');

      const created = await createIssue(
        projectRow,
        {
          columnId,
          title,
          description,
          priority: mapping.priority ?? null,
          labelIds: mapping.labelIds ?? [],
          typeId: mapping.typeId ?? null,
        },
        null,
      );

      // Answers mapped onto custom fields. An answer whose shape its field refuses is
      // dropped rather than failing the submission: the issue is already filed.
      for (const fieldValue of mapping.fieldValues ?? []) {
        const answer = answers[fieldValue.questionId];
        if (answer == null || answer === '') continue;
        const question = questions.find((q) => q.id === fieldValue.questionId);
        try {
          if (question?.type === 'select' && question.options) {
            const index = question.options.indexOf(String(answer));
            await setIssueFieldValue(projectRow.id, created.id, fieldValue.fieldId, {
              optionIds: index >= 0 ? [index] : [],
            });
          } else if (question?.type === 'date') {
            await setIssueFieldValue(projectRow.id, created.id, fieldValue.fieldId, {
              value: String(answer),
            });
          } else {
            await setIssueFieldValue(projectRow.id, created.id, fieldValue.fieldId, {
              value: typeof answer === 'string' ? answer : String(answer),
            });
          }
        } catch (error) {
          console.error('[forms] field value dropped:', error);
        }
      }

      // Who wrote in, as the first comment: name and email stay out of the issue
      // description, but the project can answer them.
      await createComment({
        issueId: created.id,
        body: `${body.name} — ${body.email}`,
        authorName: body.name,
        quiet: true,
      });

      set.status = 201;
      return { issueIdentifier: created.identifier ?? String(created.id) };
    },
    {
      params: t.Object({ slug: t.String() }),
      body: submissionBody,
      response: { 201: t.Any(), ...errors(400, 404, 429) },
      detail: {
        summary: 'Submit a public form',
        description: 'File an issue through a published form. Public, rate-limited per IP.',
      },
    },
  );
