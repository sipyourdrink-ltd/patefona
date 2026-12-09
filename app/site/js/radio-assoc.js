// The host scene supplies the book context for an editorial selection. It does not verify a passage claim.

import { I18N } from "./i18n.js?v=2026-12-09-gp05";

export const RADIO_GRADE_LEVEL = { likely: 2, assoc: 1, sceneAssoc: 1 };

/** Radio grade for a credit and its host scene, or null when nothing may be shown. */
export function radioGrade(credit, scene) {
  if (!credit || !scene || scene.grade === "adaptation") return null;
  if (credit.association === true || scene.grade === "named") return "assoc";
  if (scene.grade === "likely") return "likely";
  if (scene.grade === "association") return "sceneAssoc";
  return null; // Direct quotes await human verification against the cited edition and song.
}

export function radioGradeLabel(g, lang) {
  return (I18N[lang] || I18N.ru).radioAssocLabels[g] || "";
}
