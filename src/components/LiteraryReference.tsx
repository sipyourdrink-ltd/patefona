import type { Lang } from "../lib/usePreferences";
import { literaryLanguage, literaryText, relationLabel, type LiteraryReference as Reference } from "../lib/literary";

export function LiteraryReference({ reference, lang }: { reference: Reference; lang: Lang }) {
  const ru = lang === "ru";
  return <div className="literary-reference" lang={literaryLanguage(lang)} data-relation={reference.kind}>
    <p className="literary-reference__degree"><strong>{ru ? "Степень связи" : "Connection"}:</strong> {relationLabel(reference.kind, lang)}</p>
    <p className="literary-reference__basis">{literaryText(reference.basis, lang)}</p>
    {literaryText(reference.editorial, lang) && <div className="literary-reference__editorial">
      <p className="literary-reference__label">{ru ? "Пояснение редакции Patefona" : "A note from Patefona"}</p>
      <p>{literaryText(reference.editorial, lang)}</p>
    </div>}
    {literaryText(reference.uncertainty, lang) && <p className="literary-reference__uncertainty">{literaryText(reference.uncertainty, lang)}</p>}
    <details className="literary-reference__sources"><summary>{ru ? "Основания и источники" : "Evidence and sources"}</summary>
      <ul>{reference.sources.map((source, index) => <li key={`${source.url}-${index}`}><a href={source.url} target="_blank" rel="noopener noreferrer">{source.title}</a></li>)}</ul>
    </details>
  </div>;
}
