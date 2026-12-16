import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

// Demande BA du 15/12/2026 : le titre des documents de la Bibliothèque (documents types, documents d'une formation,
// questionnaires et quiz) et celui de la page « Émargement » du téléphone n'avaient pas de taille (2em du navigateur) :
// ils prennent la taille des autres titres de page (.entete h1).
const lire = (fichier) => readFileSync(resolve(process.cwd(), fichier), 'utf-8').replaceAll('\r\n', '\n')
const regle = (css, selecteur) => {
  const debut = css.indexOf(`\n${selecteur}{`)
  return debut < 0 ? '' : css.slice(css.indexOf('{', debut) + 1, css.indexOf('}', debut))
}
const TITRE = 'font-size:calc(20 * var(--px-texte));font-weight:700;letter-spacing:-.02em'

describe('taille des titres de page', () => {
  it('titre de référence : .entete h1 (Bibliothèque, Formations…)', () => {
    expect(regle(lire('src/index.css'), '.entete h1')).toBe(TITRE)
  })

  it('éditeur de document, de questionnaire et de quiz : même taille, sans marge (boutons sur la même ligne)', () => {
    expect(regle(lire('src/styles/modeles.css'), '.mod-entete h1')).toBe(`margin:0;${TITRE};line-height:1.25`)
  })

  it('page « Émargement » du téléphone de l’apprenant : même taille', () => {
    expect(regle(lire('src/emargement/emargement.css'), '.em-telephone h1')).toBe(`${TITRE};line-height:1.25`)
  })
})
