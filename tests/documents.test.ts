import { existsSync, readdirSync, readFileSync } from 'fs';
import { dirname, join, posix } from 'path';

// The guides (`documents/*.md`, hosted with the API docs and linked from the index) are for those
// who use the library. The working documents (`documents/working`) are for those who work on it,
// and no guide links to them. `linting.md` is a convention of the repository.

// Each file is read once, and each document's anchors are found once.
const once = <T>(of: (file: string) => T) => {
  const kept = new Map<string, T>();
  return (file: string) => {
    let value = kept.get(file);
    if (value === undefined) kept.set(file, (value = of(file)));
    return value;
  };
};
const read = once(file => readFileSync(file, 'utf-8'));
const listed = (dir: string, keep: RegExp) =>
  (readdirSync(dir, { recursive: true }) as string[])
    .filter(name => keep.test(name))
    .map(name => join(dir, name).replace(/\\/g, '/'));

const guides = readdirSync('documents')
  .filter(name => name.endsWith('.md') && name !== 'linting.md')
  .map(name => `documents/${name}`);
const documents = [...listed('documents', /\.md$/), 'README.md'];

const withoutCode = (text: string) => text.replace(/```[\s\S]*?```/g, '');
const linksOf = once(file =>
  [...withoutCode(read(file)).matchAll(/\]\(([^)\s]+)\)/g)].map(m => m[1]),
);

// The anchors of a document's headings, as GitHub makes them.
const anchorsOf = once(file => {
  const seen = new Map<string, number>();
  return new Set(
    [...withoutCode(read(file)).matchAll(/^#{1,6}\s+(.*?)\s*$/gm)].map(m => {
      const slug = m[1]
        .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
        .toLowerCase()
        .replace(/[^\p{L}\p{N}\s_-]/gu, '')
        .trim()
        .replace(/\s/g, '-');
      const count = seen.get(slug) ?? 0;
      seen.set(slug, count + 1);
      return count ? `${slug}-${count}` : slug;
    }),
  );
});

// Storybook's id of a story: its title and its export, in kebab case.
const kebab = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
const storyIds = new Set<string>();
for (const file of listed('src', /\.stories\.tsx$/)) {
  const source = read(file);
  const title = [...source.matchAll(/^ {2}title: '([^']+)'/gm)].at(-1)?.[1];
  if (!title) continue;
  storyIds.add(`${kebab(title)}--docs`);
  for (const m of source.matchAll(/^export const (\w+)/gm))
    storyIds.add(
      `${kebab(title)}--${kebab(m[1].replace(/([a-z0-9])([A-Z])/g, '$1-$2'))}`,
    );
}
for (const file of listed('src', /\.mdx$/)) {
  const title = /<Meta title="([^"]+)"/.exec(read(file))?.[1];
  if (title) storyIds.add(`${kebab(title)}--docs`);
}

const hosted = new Set<string>(
  JSON.parse(read('typedoc.json')).projectDocuments as string[],
);

describe('Documents', () => {
  test('the index links every guide', () => {
    const linked = new Set(
      linksOf('documents/index.md').map(link =>
        posix.join('documents', link.split('#')[0]),
      ),
    );
    expect(
      guides.filter(
        guide => guide !== 'documents/index.md' && !linked.has(guide),
      ),
    ).toEqual([]);
  });

  test('every guide is hosted with the API docs', () => {
    expect([...hosted].sort()).toEqual([...guides].sort());
  });

  test('no guide links to a working document', () => {
    expect(
      [...guides, 'README.md'].flatMap(guide =>
        linksOf(guide)
          .filter(link => /(^|\/)(working\/|linting\.md)/.test(link))
          .map(link => `${guide}: ${link}`),
      ),
    ).toEqual([]);
  });

  test('every link between the documents leads somewhere', () => {
    const broken: string[] = [];
    for (const file of documents)
      for (const link of linksOf(file)) {
        if (/^[a-z]+:/i.test(link)) continue;
        const [path, anchor] = link.split('#');
        const target = path
          ? posix.join(dirname(file), decodeURIComponent(path))
          : file;
        if (!existsSync(target)) broken.push(`${file}: ${link}`);
        else if (anchor && target.endsWith('.md'))
          if (!anchorsOf(target).has(anchor)) broken.push(`${file}: ${link}`);
      }
    expect(broken).toEqual([]);
  });

  // What leads nowhere among the links to Storybook and to the hosted guides in `files`.
  const brokenHostedLinks = (files: string[]) =>
    files.flatMap(file => {
      const text = read(file);
      return [
        ...[...text.matchAll(/\?path=\/(?:story|docs)\/([a-z0-9-]+)/g)]
          .map(m => m[1])
          .filter(id => !storyIds.has(id)),
        ...[...text.matchAll(/docs\/documents\/([a-z0-9-]+)\.html/g)]
          .map(m => m[1])
          .filter(name => !hosted.has(`documents/${name}.md`)),
      ].map(link => `${file}: ${link}`);
    });

  test('every link to Storybook from a guide leads somewhere', () => {
    expect(brokenHostedLinks([...guides, 'README.md'])).toEqual([]);
  });

  test(
    'every link to Storybook and to a hosted guide from the sources leads somewhere',
    { tags: ['heavy'] },
    () => {
      expect(brokenHostedLinks(listed('src', /\.(mdx|tsx?)$/))).toEqual([]);
    },
  );

  // A name in the code font that is a component, a hook or a function of this library's shape and
  // is nowhere in its sources: renamed or removed.
  test('the guides name what exists', { tags: ['heavy'] }, () => {
    const words = new Set(
      listed('src', /\.(tsx?|glsl)$/).flatMap(
        file => read(file).match(/[A-Za-z_$][\w$]*/g) ?? [],
      ),
    );
    // What a guide says is gone, and names of the reader's own or of three.js.
    const elsewhere = new Set(['documents/migration-v4.md']);
    const theirs = new Set([
      'MeshPhysicalMaterial',
      'createWorker',
      'generateSleeve',
      'myGenerator',
      'nearestTask',
    ]);
    const unknown = guides
      .filter(guide => !elsewhere.has(guide))
      .flatMap(guide =>
        [...withoutCode(read(guide)).matchAll(/`([A-Za-z]\w*)[^`\n]*`/g)]
          .map(m => m[1])
          .filter(
            name =>
              /[a-z][A-Z]/.test(name) && !words.has(name) && !theirs.has(name),
          )
          .map(name => `${guide}: ${name}`),
      );
    expect(unknown).toEqual([]);
  });
});
