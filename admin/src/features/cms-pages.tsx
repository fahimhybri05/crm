'use client';

import {
  api,
  PLAN_CATEGORIES,
  pagePath,
  pageSaveBody,
  type PageBlockInput,
  type ResponseOf,
} from '@crm/contracts';
import { zodResolver } from '@hookform/resolvers/zod';
import type { ColumnDef } from '@tanstack/react-table';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import {
  Controller,
  useFieldArray,
  useForm,
  type Control,
  type FieldPath,
  type UseFormRegister,
} from 'react-hook-form';
import { toast } from 'sonner';
import type { z } from 'zod';
import { DataTable } from '@/components/data-table';
import { Page, Panel, ViewportPage } from '@/components/page';
import { Dialog } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Empty, ErrorNotice, Loading, Notice, Tag } from '@/components/ui/feedback';
import { CheckField, SelectField, TextArea, TextField } from '@/components/ui/field';
import { ApiProblem, callApi, useAction, useApi } from '@/lib/api';
import { formatTime } from '@/lib/format';
import { RecordDialog } from './record-dialog';

type Summary = ResponseOf<typeof api.cmsPages.list>['items'][number];
type CmsPage = ResponseOf<typeof api.cmsPages.get>;
type Values = z.input<typeof pageSaveBody>;
type Output = z.output<typeof pageSaveBody>;
type BlockType = PageBlockInput['type'];

const CATEGORY_LABELS: Record<(typeof PLAN_CATEGORIES)[number], string> = {
  internet: 'Internet',
  tv: 'TV',
  bundle: 'Bundles',
  business_internet: 'Business Internet',
  home_internet_5g: '5G Home Internet',
  mobile: 'Mobile',
  home_phone: 'Home Phone',
};

/** What each kind of block is called, and how a new one starts. */
const BLOCKS: Record<BlockType, { label: string; about: string; create: () => PageBlockInput }> = {
  hero: {
    label: 'Hero',
    about: 'The headline at the top, with the address form.',
    create: () => ({
      type: 'hero',
      headline: 'New headline',
      subheadline: null,
      highlights: [],
      ctaLabel: 'Check availability',
      imageUrl: null,
      addressForm: true,
    }),
  },
  plans: {
    label: 'Plans',
    about: 'Plan cards, with prices from Pricing plans.',
    create: () => ({
      type: 'plans',
      heading: 'Plans',
      intro: null,
      categories: ['internet'],
      limit: 6,
    }),
  },
  services: {
    label: 'Services',
    about: 'A list of services, each with a link.',
    create: () => ({
      type: 'services',
      heading: 'Services',
      intro: null,
      items: [{ title: 'Service', text: 'What it is.', href: null, linkLabel: null }],
    }),
  },
  features: {
    label: 'Reasons',
    about: 'Short points, such as why to buy from you.',
    create: () => ({
      type: 'features',
      heading: 'Why choose us',
      intro: null,
      items: [{ title: 'A reason', text: 'Why it matters.' }],
    }),
  },
  steps: {
    label: 'Steps',
    about: 'A numbered sequence, such as how signing up works.',
    create: () => ({
      type: 'steps',
      heading: 'How it works',
      intro: null,
      items: [{ title: 'First step', text: 'What happens.' }],
    }),
  },
  faq: {
    label: 'Questions',
    about: 'Questions and answers that open on a click.',
    create: () => ({
      type: 'faq',
      heading: 'Questions',
      items: [{ question: 'A question?', answer: 'The answer.' }],
    }),
  },
  testimonials: {
    label: 'Testimonials',
    about: 'What customers said.',
    create: () => ({
      type: 'testimonials',
      heading: 'What customers say',
      items: [{ quote: 'A quote.', name: 'A customer', place: null }],
    }),
  },
  richText: {
    label: 'Text',
    about: 'Paragraphs, headings and lists.',
    create: () => ({ type: 'richText', heading: null, body: 'Your text.' }),
  },
  leadForm: {
    label: 'Lead form',
    about: 'The contact form, with the address and contact details.',
    create: () => ({
      type: 'leadForm',
      heading: 'Get your best offer',
      intro: null,
      serviceInterest: null,
    }),
  },
  cta: {
    label: 'Call to action',
    about: 'A banner with one button.',
    create: () => ({
      type: 'cta',
      headline: 'Ready to switch?',
      text: null,
      ctaLabel: 'Check availability',
      href: '#lead-form',
    }),
  },
};
const BLOCK_TYPES = Object.keys(BLOCKS) as BlockType[];

export function CmsPagesPage() {
  const query = useApi(api.cmsPages.list);
  const router = useRouter();
  const starter = useAction(api.cmsPages.addStarter, ['website'], (result) =>
    toast.success(
      result.created.length > 0
        ? `Added ${result.created.length} pages, unpublished`
        : 'Every starter page exists',
    ),
  );
  const missing = query.data?.missingStarterPages ?? [];
  const columns = useMemo<ColumnDef<Summary>[]>(
    () => [
      {
        id: 'title',
        header: 'Page',
        accessorFn: (page) => page.title,
        meta: { hideable: false, filterVariant: 'text' },
        cell: ({ row: { original: page } }) => (
          <Link href={`/website/pages/${page.id}`} className="font-semibold text-primary">
            {page.title}
          </Link>
        ),
      },
      {
        id: 'path',
        header: 'Address',
        accessorFn: (page) => pagePath(page.slug),
        cell: ({ getValue }) => <code>{String(getValue())}</code>,
      },
      {
        id: 'published',
        header: 'On the website',
        accessorFn: (page) => (page.published ? 'Published' : 'Draft'),
        cell: ({ row: { original: page } }) =>
          page.published ? <Tag tone="good">Published</Tag> : <Tag>Draft</Tag>,
      },
      {
        id: 'menu',
        header: 'Menu',
        accessorFn: (page) => page.navLabel ?? '',
        cell: ({ row: { original: page } }) =>
          page.navLabel ? `${page.navLabel} (${page.navOrder})` : 'Not in the menu',
      },
      { id: 'blocks', header: 'Blocks', accessorFn: (page) => page.blockCount },
      {
        id: 'updated',
        header: 'Changed',
        accessorFn: (page) => page.updatedAt,
        cell: ({ row: { original: page } }) => formatTime(page.updatedAt),
      },
    ],
    [],
  );
  return (
    <ViewportPage>
      {missing.length > 0 && (
        <Panel
          title="Starter pages"
          description={`Add ${missing.length} pages with starting text (${missing.join(', ')}). They stay unpublished until you publish each one.`}
          actions={
            <Button
              variant="primary"
              pending={starter.isPending}
              onClick={() => starter.mutate({})}
            >
              Add starter pages
            </Button>
          }
        >
          <ErrorNotice error={starter.error} onRetry={() => starter.mutate({})} />
        </Panel>
      )}
      <Panel flush fillHeight>
        <DataTable
          title="Website pages"
          titleAs="h1"
          subtitle="Each page is a list of blocks. Prices come from Pricing plans; the header and footer from Website settings."
          label="Website pages"
          gridId="cms-pages"
          fillHeight
          query={query}
          columns={columns}
          empty={
            <Empty
              title="No pages yet"
              description="Add the starter pages above, or a new page, to start the website."
            />
          }
          toolbarExtra={
            <RecordDialog
              endpoint={api.cmsPages.create}
              variant="primary"
              className="h-8 px-2.5 text-xs"
              button={
                <>
                  <Plus aria-hidden /> New page
                </>
              }
              title="New page"
              done="Page added"
              save="Add page"
              refresh={['website']}
              onDone={(page) => router.push(`/website/pages/${page.id}`)}
              toRequest={(read) => ({
                body: { title: read('title') ?? '', slug: read('slug') ?? '', blocks: [] },
              })}
            >
              <TextField label="Title" name="title" required />
              <TextField
                label="Address"
                name="slug"
                required
                hint="Lowercase words joined by hyphens, such as fibre-internet. The page opens at /fibre-internet."
              />
            </RecordDialog>
          }
        />
      </Panel>
    </ViewportPage>
  );
}

export function CmsPageEditorPage({ id }: { id: string }) {
  const page = useApi(api.cmsPages.get, { params: { id } });
  if (page.error) {
    return (
      <Page title="Website page" back={{ href: '/website/pages', label: 'Website pages' }}>
        <ErrorNotice error={page.error} onRetry={() => void page.refetch()} />
      </Page>
    );
  }
  if (!page.data) return <Loading label="Reading the page" />;
  // A new key after each save starts the form from what was saved, with the new version.
  return (
    <PageEditor key={page.data.version} page={page.data} onReload={() => void page.refetch()} />
  );
}

const toValues = (page: CmsPage | Values): Values => ({
  slug: page.slug,
  title: page.title,
  navLabel: page.navLabel ?? null,
  navOrder: page.navOrder ?? 0,
  published: page.published ?? false,
  seoTitle: page.seoTitle ?? null,
  metaDescription: page.metaDescription ?? null,
  ogImageUrl: page.ogImageUrl ?? null,
  canonicalUrl: page.canonicalUrl ?? null,
  blocks: page.blocks,
});

/** An empty optional field is sent as null, which the contract reads as "not set". */
const blankToNull = { setValueAs: (value: unknown) => (value === '' ? null : value) };

function PageEditor({ page, onReload }: { page: CmsPage; onReload: () => void }) {
  const {
    control,
    register,
    handleSubmit,
    setError,
    reset,
    getValues,
    formState: { errors, isDirty },
  } = useForm<Values, unknown, Output>({
    resolver: zodResolver(pageSaveBody),
    defaultValues: toValues(page),
  });
  const blocks = useFieldArray({ control, name: 'blocks' });
  const [adding, setAdding] = useState<BlockType>('richText');
  const [loaded, setLoaded] = useState<number | null>(null);
  const [removing, setRemoving] = useState<number | null>(null);
  const save = useAction(api.cmsPages.save, ['website'], () => toast.success('Page saved'));
  const error = (path: string) => fieldError(errors, path);
  const unsaved = isDirty || loaded !== null;
  const conflict =
    save.error instanceof ApiProblem && save.error.problem.code === 'version_conflict';

  useEffect(() => {
    if (!unsaved) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [unsaved]);

  const submit = handleSubmit((body) =>
    save.mutate(
      { request: { params: { id: page.id }, body }, version: page.version },
      {
        onError: (failure) => {
          if (!(failure instanceof ApiProblem)) return;
          for (const issue of failure.problem.issues ?? []) {
            setError(issue.path as FieldPath<Values>, { message: issue.message });
          }
        },
      },
    ),
  );

  const loadRevision = async (version: number) => {
    const revision = await callApi(api.cmsPages.revision, { params: { id: page.id, version } });
    // An old version brings back the content, not the address or whether the page is live.
    reset(
      {
        ...toValues(revision.content),
        slug: getValues('slug'),
        published: getValues('published'),
      },
      { keepDefaultValues: true },
    );
    setLoaded(version);
    toast.info(`Version ${version} is in the editor. Save to make it the page again.`);
  };

  return (
    <Page
      title={page.title}
      about={
        <>
          Opens at <code>{pagePath(page.slug)}</code> on the website.{' '}
          {page.published ? 'Published.' : 'Not published yet.'}
        </>
      }
      back={{ href: '/website/pages', label: 'Website pages' }}
      actions={
        <Button
          variant="primary"
          pending={save.isPending}
          disabled={!unsaved}
          onClick={() => void submit()}
        >
          Save page
        </Button>
      }
    >
      <form
        noValidate
        onSubmit={(event) => void submit(event)}
        className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_22rem]"
      >
        <div className="grid min-w-0 gap-5">
          {conflict ? (
            <Notice tone="critical">
              <p role="alert">
                Someone saved this page after you opened it. Reload it to see their version; your
                changes here are not kept.
              </p>
              <Button className="mt-2" onClick={onReload}>
                Reload page
              </Button>
            </Notice>
          ) : (
            save.error &&
            !(save.error instanceof ApiProblem && save.error.problem.issues) && (
              <ErrorNotice error={save.error} onRetry={() => void submit()} />
            )
          )}
          {page.droppedBlocks > 0 && (
            <Notice>
              <p>
                {page.droppedBlocks === 1
                  ? 'One saved block is of a kind this version no longer shows.'
                  : `${page.droppedBlocks} saved blocks are of a kind this version no longer shows.`}{' '}
                Saving removes them from the page; the earlier versions still hold them.
              </p>
            </Notice>
          )}
          {blocks.fields.length === 0 && (
            <Panel title="No blocks yet">
              <p className="text-muted">
                Add the first block below. A page usually starts with a hero.
              </p>
            </Panel>
          )}
          {blocks.fields.map((field, index) => {
            const type = field.type;
            return (
              <Panel
                key={field.id}
                title={`${index + 1}. ${BLOCKS[type].label}`}
                description={BLOCKS[type].about}
                actions={
                  <div className="flex gap-1">
                    <Button
                      variant="quiet"
                      aria-label="Move up"
                      disabled={index === 0}
                      onClick={() => blocks.move(index, index - 1)}
                    >
                      <ArrowUp aria-hidden />
                    </Button>
                    <Button
                      variant="quiet"
                      aria-label="Move down"
                      disabled={index === blocks.fields.length - 1}
                      onClick={() => blocks.move(index, index + 1)}
                    >
                      <ArrowDown aria-hidden />
                    </Button>
                    <Button
                      variant="quiet"
                      aria-label={`Remove block ${index + 1}, ${BLOCKS[type].label}`}
                      onClick={() => setRemoving(index)}
                    >
                      <Trash2 aria-hidden />
                    </Button>
                  </div>
                }
              >
                <BlockFields
                  // A moved block gets a new path, so its repeating fields start again from it.
                  key={`${field.id}-${index}`}
                  type={type}
                  base={`blocks.${index}`}
                  control={control}
                  register={register}
                  error={error}
                />
              </Panel>
            );
          })}
          <Dialog
            title={
              removing === null
                ? 'Remove block'
                : `Remove block ${removing + 1}, ${BLOCKS[blocks.fields[removing]?.type ?? 'richText'].label}?`
            }
            description="The block leaves the page when you save. Earlier versions keep it."
            open={removing !== null}
            onClose={() => setRemoving(null)}
          >
            <div className="flex justify-end gap-2">
              <Button onClick={() => setRemoving(null)}>Keep it</Button>
              <Button
                variant="danger"
                onClick={() => {
                  if (removing !== null) blocks.remove(removing);
                  setRemoving(null);
                }}
              >
                Remove block
              </Button>
            </div>
          </Dialog>
          <Panel title="Add a block">
            <div className="flex flex-wrap items-end gap-3">
              <SelectField
                label="Kind"
                value={adding}
                onChange={(event) => setAdding(event.target.value as BlockType)}
                options={BLOCK_TYPES.map((type) => [type, BLOCKS[type].label])}
                hint={BLOCKS[adding].about}
              />
              <Button onClick={() => blocks.append(BLOCKS[adding].create())}>
                <Plus aria-hidden /> Add {BLOCKS[adding].label.toLowerCase()}
              </Button>
            </div>
            {errors.blocks?.message && (
              <p className="mt-2 text-critical">{errors.blocks.message}</p>
            )}
          </Panel>
        </div>
        <div className="grid content-start gap-5">
          <Panel title="Page">
            <div className="grid gap-4">
              <TextField label="Title" error={error('title')} {...register('title')} />
              <TextField
                label="Address"
                hint='"home" is the front page.'
                error={error('slug')}
                {...register('slug')}
              />
              <CheckField label="Published on the website" {...register('published')} />
              <TextField
                label="Menu label"
                hint="Empty: the page is not in the menu."
                error={error('navLabel')}
                {...register('navLabel')}
              />
              <TextField
                label="Menu order"
                type="number"
                min={0}
                error={error('navOrder')}
                {...register('navOrder', { valueAsNumber: true })}
              />
            </div>
          </Panel>
          <Panel title="Search engines">
            <div className="grid gap-4">
              <TextField
                label="Browser title"
                hint="Empty: the page title."
                error={error('seoTitle')}
                {...register('seoTitle')}
              />
              <TextArea
                label="Description"
                hint="Up to 320 characters, shown under the title in search results."
                error={error('metaDescription')}
                {...register('metaDescription')}
              />
              <TextField
                label="Share image address"
                error={error('ogImageUrl')}
                {...register('ogImageUrl', blankToNull)}
              />
              <TextField
                label="Canonical address"
                hint="Only when another address holds the main copy."
                error={error('canonicalUrl')}
                {...register('canonicalUrl', blankToNull)}
              />
            </div>
          </Panel>
          <Revisions
            pageId={page.id}
            current={page.version}
            loaded={loaded}
            onLoad={loadRevision}
          />
        </div>
      </form>
    </Page>
  );
}

function Revisions({
  pageId,
  current,
  loaded,
  onLoad,
}: {
  pageId: string;
  current: number;
  loaded: number | null;
  onLoad: (version: number) => Promise<void>;
}) {
  // Each entry is the cursor of a page of versions; the first page has none.
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]);
  const cursor = cursors[cursors.length - 1];
  const query = useApi(api.cmsPages.revisions, {
    params: { id: pageId },
    query: { limit: 20, ...(cursor && { cursor }) },
  });
  const [failed, setFailed] = useState<Error | null>(null);
  const next = query.data?.nextCursor ?? null;
  return (
    <Panel title="Earlier versions" description="Every save is kept. Open one to bring it back.">
      <ErrorNotice error={query.error ?? failed} onRetry={() => void query.refetch()} />
      <ul className="grid gap-2">
        {(query.data?.items ?? []).map((revision) => (
          <li key={revision.version} className="flex items-center justify-between gap-2">
            <span>
              <span className="font-semibold">Version {revision.version}</span>
              <span className="block text-xs text-muted">
                {formatTime(revision.createdAt)}, {revision.createdBy.name}
              </span>
            </span>
            {revision.version === current ? (
              <Tag tone="good">Saved now</Tag>
            ) : (
              <Button
                variant="quiet"
                disabled={loaded === revision.version}
                onClick={() =>
                  void onLoad(revision.version).then(
                    () => setFailed(null),
                    (error: unknown) =>
                      setFailed(error instanceof Error ? error : new Error('Not loaded')),
                  )
                }
              >
                {loaded === revision.version ? 'In the editor' : 'Open'}
              </Button>
            )}
          </li>
        ))}
      </ul>
      {(cursors.length > 1 || next) && (
        <div className="mt-3 flex gap-2">
          <Button disabled={cursors.length === 1} onClick={() => setCursors(cursors.slice(0, -1))}>
            Newer
          </Button>
          <Button disabled={!next} onClick={() => next && setCursors([...cursors, next])}>
            Older
          </Button>
        </div>
      )}
    </Panel>
  );
}

interface FieldsProps {
  base: string;
  control: Control<Values, unknown, Output>;
  register: UseFormRegister<Values>;
  error: (path: string) => string | undefined;
}

/** The fields of one block. `base` is its path in the form, such as blocks.2. */
function BlockFields({ type, ...props }: FieldsProps & { type: BlockType }) {
  const { base, register, error } = props;
  const text = (key: string, label: string, hint?: string) => (
    <TextField
      label={label}
      hint={hint}
      error={error(`${base}.${key}`)}
      {...register(`${base}.${key}` as FieldPath<Values>)}
    />
  );
  const area = (key: string, label: string, hint?: string, rows = 3) => (
    <TextArea
      label={label}
      hint={hint}
      rows={rows}
      error={error(`${base}.${key}`)}
      {...register(`${base}.${key}` as FieldPath<Values>)}
    />
  );
  switch (type) {
    case 'hero':
      return (
        <div className="grid gap-4">
          {text('headline', 'Headline')}
          {area('subheadline', 'Text under the headline')}
          <LinesField {...props} name="highlights" label="Short points" max={6} />
          <div className="grid gap-4 sm:grid-cols-2">
            {text('ctaLabel', 'Button label')}
            <TextField
              label="Background image address"
              error={error(`${base}.imageUrl`)}
              {...register(`${base}.imageUrl` as FieldPath<Values>, blankToNull)}
            />
          </div>
          <CheckField
            label="Show the address form in the hero"
            {...register(`${base}.addressForm` as FieldPath<Values>)}
          />
        </div>
      );
    case 'plans':
      return (
        <div className="grid gap-4">
          {text('heading', 'Heading')}
          {area('intro', 'Introduction')}
          <CategoriesField {...props} />
          <TextField
            label="Most plans shown"
            type="number"
            min={1}
            max={24}
            error={error(`${base}.limit`)}
            {...register(`${base}.limit` as FieldPath<Values>, { valueAsNumber: true })}
          />
        </div>
      );
    case 'services':
      return (
        <div className="grid gap-4">
          {text('heading', 'Heading')}
          {area('intro', 'Introduction')}
          <ItemsField
            {...props}
            label="Services"
            max={8}
            fields={[
              ['title', 'Name'],
              ['text', 'Text', 'area'],
              ['href', 'Link', 'link'],
              ['linkLabel', 'Link label'],
            ]}
            create={() => ({ title: '', text: '', href: null, linkLabel: null })}
          />
        </div>
      );
    case 'features':
    case 'steps':
      return (
        <div className="grid gap-4">
          {text('heading', 'Heading')}
          {area('intro', 'Introduction')}
          <ItemsField
            {...props}
            label={type === 'steps' ? 'Steps' : 'Points'}
            max={type === 'steps' ? 6 : 12}
            fields={[
              ['title', 'Title'],
              ['text', 'Text', 'area'],
            ]}
            create={() => ({ title: '', text: '' })}
          />
        </div>
      );
    case 'faq':
      return (
        <div className="grid gap-4">
          {text('heading', 'Heading')}
          <ItemsField
            {...props}
            label="Questions"
            max={40}
            fields={[
              ['question', 'Question'],
              ['answer', 'Answer', 'area'],
            ]}
            create={() => ({ question: '', answer: '' })}
          />
        </div>
      );
    case 'testimonials':
      return (
        <div className="grid gap-4">
          {text('heading', 'Heading')}
          <ItemsField
            {...props}
            label="Testimonials"
            max={12}
            fields={[
              ['quote', 'Quote', 'area'],
              ['name', 'Name'],
              ['place', 'Town'],
            ]}
            create={() => ({ quote: '', name: '', place: null })}
          />
        </div>
      );
    case 'richText':
      return (
        <div className="grid gap-4">
          {text('heading', 'Heading')}
          {area(
            'body',
            'Text',
            'Leave a blank line between paragraphs. Start a line with "## " for a heading or "- " for a list item.',
            10,
          )}
        </div>
      );
    case 'leadForm':
      return (
        <div className="grid gap-4">
          {text('heading', 'Heading')}
          {area('intro', 'Introduction')}
          {text(
            'serviceInterest',
            'Service chosen in advance',
            'A service code from Website settings, such as internet. Empty: the visitor chooses.',
          )}
        </div>
      );
    case 'cta':
      return (
        <div className="grid gap-4">
          {text('headline', 'Headline')}
          {area('text', 'Text')}
          <div className="grid gap-4 sm:grid-cols-2">
            {text('ctaLabel', 'Button label')}
            {text('href', 'Button link', 'A page such as /internet, #lead-form, or a web address.')}
          </div>
        </div>
      );
  }
}

/** A list of short texts, one per line. */
function LinesField({
  base,
  control,
  error,
  name,
  label,
  max,
}: FieldsProps & { name: string; label: string; max: number }) {
  return (
    <Controller
      control={control}
      name={`${base}.${name}` as FieldPath<Values>}
      render={({ field }) => (
        <LinesInput
          label={label}
          hint={`One per line, up to ${max}.`}
          error={error(`${base}.${name}`)}
          value={Array.isArray(field.value) ? (field.value as string[]) : []}
          onChange={field.onChange}
          onBlur={field.onBlur}
        />
      )}
    />
  );
}

/**
 * Keeps what the person types, blank lines included, while the form holds the trimmed list;
 * rebuilding the text from the list would drop a new line as soon as it was typed.
 */
function LinesInput({
  value,
  onChange,
  onBlur,
  ...props
}: {
  label: string;
  hint: string;
  error: string | undefined;
  value: string[];
  onChange: (lines: string[]) => void;
  onBlur: () => void;
}) {
  const [text, setText] = useState(() => value.join('\n'));
  const lines = (raw: string) =>
    raw
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);
  // A reset (such as opening an earlier version) replaces the list from outside.
  const outside = value.join('\n');
  if (outside !== lines(text).join('\n')) setText(outside);
  return (
    <TextArea
      {...props}
      rows={3}
      value={text}
      onChange={(event) => {
        setText(event.target.value);
        onChange(lines(event.target.value));
      }}
      onBlur={() => {
        setText(lines(text).join('\n'));
        onBlur();
      }}
    />
  );
}

function CategoriesField({ base, control, error }: FieldsProps) {
  return (
    <Controller
      control={control}
      name={`${base}.categories` as FieldPath<Values>}
      render={({ field }) => {
        const chosen = Array.isArray(field.value) ? (field.value as string[]) : [];
        return (
          <fieldset className="grid gap-2">
            <legend className="mb-1 font-medium">Plan categories</legend>
            <div className="flex flex-wrap gap-x-5 gap-y-2">
              {PLAN_CATEGORIES.map((category) => (
                <CheckField
                  key={category}
                  label={CATEGORY_LABELS[category]}
                  checked={chosen.includes(category)}
                  onChange={(event) =>
                    field.onChange(
                      event.target.checked
                        ? [...chosen, category]
                        : chosen.filter((item) => item !== category),
                    )
                  }
                />
              ))}
            </div>
            {error(`${base}.categories`) && (
              <p className="text-critical">{error(`${base}.categories`)}</p>
            )}
          </fieldset>
        );
      }}
    />
  );
}

type ItemField = readonly [key: string, label: string, kind?: 'area' | 'link'];

/** A repeating group, such as the questions of a FAQ block. */
function ItemsField({
  base,
  control,
  register,
  error,
  label,
  max,
  fields,
  create,
}: FieldsProps & {
  label: string;
  max: number;
  fields: readonly ItemField[];
  create: () => Record<string, string | null>;
}) {
  // The path is built at run time; every block kind that reaches here has an "items" array.
  const items = useFieldArray({ control, name: `${base}.items` as 'blocks.0.items' });
  return (
    <fieldset className="grid gap-3">
      <legend className="mb-1 font-medium">{label}</legend>
      {items.fields.map((item, index) => (
        <div key={item.id} className="grid gap-3 rounded-2xl border p-4">
          <div className="flex items-center justify-between">
            <span className="text-sm font-semibold text-muted">
              {label} {index + 1}
            </span>
            <div className="flex gap-1">
              <Button
                variant="quiet"
                aria-label="Move up"
                disabled={index === 0}
                onClick={() => items.move(index, index - 1)}
              >
                <ArrowUp aria-hidden />
              </Button>
              <Button
                variant="quiet"
                aria-label="Move down"
                disabled={index === items.fields.length - 1}
                onClick={() => items.move(index, index + 1)}
              >
                <ArrowDown aria-hidden />
              </Button>
              <Button
                variant="quiet"
                aria-label={`Remove ${label.toLowerCase()} ${index + 1}`}
                disabled={items.fields.length === 1}
                onClick={() => items.remove(index)}
              >
                <Trash2 aria-hidden />
              </Button>
            </div>
          </div>
          {fields.map(([key, fieldLabel, kind]) => {
            const path = `${base}.items.${index}.${key}`;
            return kind === 'area' ? (
              <TextArea
                key={key}
                label={fieldLabel}
                rows={3}
                error={error(path)}
                {...register(path as FieldPath<Values>)}
              />
            ) : (
              <TextField
                key={key}
                label={fieldLabel}
                error={error(path)}
                {...register(path as FieldPath<Values>, kind === 'link' ? blankToNull : undefined)}
              />
            );
          })}
        </div>
      ))}
      <div>
        <Button
          disabled={items.fields.length >= max}
          onClick={() => items.append(create() as never)}
        >
          <Plus aria-hidden /> Add
        </Button>
      </div>
      {error(`${base}.items`) && <p className="text-critical">{error(`${base}.items`)}</p>}
    </fieldset>
  );
}

/** The message of the error at a dotted path, such as blocks.2.items.0.title. */
function fieldError(errors: object, path: string): string | undefined {
  let node: unknown = errors;
  for (const key of path.split('.')) {
    if (node === null || typeof node !== 'object') return undefined;
    node = (node as Record<string, unknown>)[key];
  }
  if (node === null || typeof node !== 'object') return undefined;
  const message = (node as { message?: unknown }).message;
  return typeof message === 'string' ? message : undefined;
}
