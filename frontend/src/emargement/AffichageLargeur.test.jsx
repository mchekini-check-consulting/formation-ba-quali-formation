import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { OngletEmargement } from './OngletEmargement'

// Affichage : pleine largeur du logiciel, et cartes des demi-journées dans un cadre par jour (maquette prototype-sessions ›
// Émargement, emday2 / emcard) : la date et le nombre de demi-journées en haut du cadre ; dans chaque carte, l'icône et
// la pastille en haut, la demi-journée et les attendus (ou le formateur) en bas, les boutons en bas à droite.
const lire = (fichier) => readFileSync(resolve(process.cwd(), fichier), 'utf-8')
const EMARGEMENT = lire('src/emargement/emargement.css')
const INDEX = lire('src/index.css')
const regle = (css, selecteur) => {
  const debut = css.indexOf(`\n${selecteur}{`)
  return debut < 0 ? '' : css.slice(css.indexOf('{', debut) + 1, css.indexOf('}', debut))
}

const feuille = (statut, extra = {}) => ({ id: 1, date: '2026-12-07', periode: 'MATIN', periode_libelle: 'Matin',
  heure_debut: '9h00', heure_fin: '12h30', statut, attendus: 2, signes: 0, formateur: 'Nadia Benali', ...extra })

function afficher(f) {
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ aujourd_hui: '2026-12-07', feuilles: [f].flat() }) })))
  render(<MemoryRouter><OngletEmargement session={{ id: 5 }} /></MemoryRouter>)
}
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe('Pleine largeur du logiciel', () => {
  it('le contenu prend toute la largeur à côté du menu, même marge à gauche et à droite', () => {
    const contenu = regle(INDEX, '.contenu')
    expect(contenu).not.toContain('max-width')
    expect(contenu).not.toContain('margin:0 auto')
    expect(contenu).toContain('padding:24px 32px 48px')
    expect(INDEX).toContain('.contenu{padding:24px 24px 48px}')
  })

  it('le formulaire de la formation garde une largeur de lecture, aligné à gauche', () => {
    const base = regle(lire('src/styles/maquette.css'), '.grid-base')
    expect(base).toContain('max-width:960px')
    expect(base).not.toContain('margin')
  })
})

describe('Un cadre par jour, des cartes pour les demi-journées (prototype-sessions, emday2 / emcard)', () => {
  it('un cadre blanc par jour : la date, « Aujourd’hui » et « 2 demi-journées » à droite', async () => {
    afficher([feuille('A_LANCER'), feuille('A_VENIR', { id: 2, periode: 'APRES_MIDI', periode_libelle: 'Après-midi', heure_debut: '13h30', heure_fin: '17h00' })])
    const carte = await screen.findByRole('article', { name: 'Matin 9 h 00 – 12 h 30' })
    const jour = carte.closest('.em-jour')
    expect(jour.querySelector('h3').textContent).toBe('Lundi 7 décembreAujourd’hui')
    expect(jour.querySelector('.em-jour-sous').textContent).toBe('2 demi-journées')
    expect(jour.querySelectorAll('article')).toHaveLength(2)
    const cadre = regle(EMARGEMENT, '.em-jour')
    expect(cadre).toContain('border:1px solid var(--line)')
    expect(cadre).toContain('border-radius:16px')
    expect(regle(EMARGEMENT, '.em-jour-sous')).toContain('margin-left:auto')
  })

  it('une seule demi-journée : « 1 demi-journée »', async () => {
    afficher(feuille('A_LANCER'))
    const carte = await screen.findByRole('article', { name: 'Matin 9 h 00 – 12 h 30' })
    expect(carte.closest('.em-jour').querySelector('.em-jour-sous').textContent).toBe('1 demi-journée')
  })

  it('matin : soleil sur fond vert, pastille en haut à droite ; en bas le texte puis les boutons', async () => {
    afficher(feuille('A_LANCER'))
    const carte = await screen.findByRole('article', { name: 'Matin 9 h 00 – 12 h 30' })
    expect(carte.className).toBe('em-demi em-demi-matin')
    const [haut, bas] = carte.children
    expect(haut.firstElementChild.className).toBe('em-demi-ic')
    expect(haut.lastElementChild.className).toMatch(/^pill /)
    expect(haut.lastElementChild.textContent).toBe('À lancer')
    expect(haut.querySelector('.em-demi-ic svg')).toBeTruthy()
    expect(bas.querySelector('.em-demi-texte').textContent).toBe('Matin 9 h 00 – 12 h 302 apprenants attendus')
    expect([...bas.querySelectorAll('.em-demi-actions button')].map((b) => b.textContent)).toEqual(['Ouvrir', '▶ Lancer'])
    expect(regle(EMARGEMENT, '.em-demi-matin .em-demi-ic')).toContain('#0F766E')
  })

  it('après-midi en cours : coucher de soleil sur fond bleu canard, le formateur, « Voir la feuille » et « QR code »', async () => {
    afficher(feuille('EN_COURS', { periode: 'APRES_MIDI', periode_libelle: 'Après-midi', heure_debut: '13h30', heure_fin: '17h00', signes: 1 }))
    const carte = await screen.findByRole('article', { name: 'Après-midi 13 h 30 – 17 h 00' })
    expect(carte.className).toBe('em-demi em-demi-apres')
    expect(carte.querySelector('.em-demi-texte p').textContent).toBe('Nadia Benali')
    expect([...carte.querySelectorAll('.em-demi-actions button')].map((b) => b.textContent)).toEqual(['Voir la feuille', 'QR code'])
    expect(regle(EMARGEMENT, '.em-demi-apres .em-demi-ic')).toContain('#0E7490')
  })

  it('cartes de 176 px, boutons de 36 px en bas à droite ; survol ; rien si animations réduites ; petit écran', () => {
    expect(regle(EMARGEMENT, '.em-demi')).toContain('min-height:176px')
    expect(regle(EMARGEMENT, '.em-demi-actions .btn')).toContain('height:36px')
    expect(regle(EMARGEMENT, '.em-demi-actions')).toContain('margin-left:auto')
    expect(regle(EMARGEMENT, '.em-demi:hover')).toContain('border-color:var(--brand)')
    expect(regle(EMARGEMENT, '.em-demi:hover')).toContain('box-shadow')
    expect(EMARGEMENT).toContain('@media (prefers-reduced-motion:reduce){.em-demi{transition:none}}')
    expect(EMARGEMENT).toContain('@media (max-width:900px){.em-demis{grid-template-columns:1fr}}')
    expect(EMARGEMENT).toMatch(/@media \(max-width:640px\)\{[^\n]*\.em-demi-bas\{flex-direction:column/)
  })
})
