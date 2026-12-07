import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { OngletEmargement } from './OngletEmargement'

// Affichage : pleine largeur du logiciel, et cartes des demi-journées sur une ligne (maquette prototype-sessions ›
// Émargement › Aujourd'hui) : à gauche la demi-journée et les attendus (ou le formateur), à droite la pastille puis
// les boutons ; sur petit écran, pastille et boutons passent sous le texte.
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
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ aujourd_hui: '2026-12-07', feuilles: [f] }) })))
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

describe('Cartes des demi-journées sur une ligne', () => {
  it('à gauche « Matin 9 h 00 – 12 h 30 » et les attendus ; à droite la pastille puis les boutons', async () => {
    afficher(feuille('A_LANCER'))
    const carte = await screen.findByRole('article', { name: 'Matin 9 h 00 – 12 h 30' })
    const [texte, actions] = carte.children
    expect(texte.className).toBe('em-demi-texte')
    expect(texte.textContent).toBe('Matin 9 h 00 – 12 h 302 apprenants attendus')
    expect(actions.className).toBe('em-demi-actions')
    expect([...actions.children].map((e) => e.textContent)).toEqual(['À lancer', 'Ouvrir', '▶ Lancer'])
  })

  it('en cours : pastille, « Voir la feuille » et « QR code » à droite ; le formateur à gauche', async () => {
    afficher(feuille('EN_COURS', { signes: 1 }))
    const carte = await screen.findByRole('article', { name: 'Matin 9 h 00 – 12 h 30' })
    expect(carte.querySelector('.em-demi-texte p').textContent).toBe('Nadia Benali')
    const actions = carte.querySelector('.em-demi-actions')
    expect(actions.firstElementChild.className).toMatch(/^pill /)
    expect([...actions.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Voir la feuille', 'QR code'])
  })

  it('une ligne, boutons alignés à droite ; petit écran : boutons sous le texte', () => {
    expect(regle(EMARGEMENT, '.em-demi')).toContain('justify-content:space-between')
    expect(regle(EMARGEMENT, '.em-demi-actions')).toContain('margin-left:auto')
    expect(regle(EMARGEMENT, '.em-demi-actions')).toContain('justify-content:flex-end')
    expect(EMARGEMENT).toContain('@media (max-width:640px){.em-demi{flex-direction:column;align-items:stretch}')
  })
})
