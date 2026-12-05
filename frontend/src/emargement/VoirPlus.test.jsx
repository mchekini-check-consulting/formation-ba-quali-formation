import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { OngletEmargement } from './OngletEmargement'
import { joursAffiches, texteJours } from './reglesEmargement'

// Onglet Émargement, « À venir » (maquette prototype-sessions, em-more) : seulement le prochain jour (matin et
// après-midi), puis sous la liste un trait fin, « 1 jour sur 6 » et « Voir plus » (3 jours de plus à chaque clic) ;
// tout affiché : « Voir moins ».
const CSS = readFileSync(resolve(process.cwd(), 'src/emargement/emargement.css'), 'utf-8')
const regle = (selecteur) => {
  const debut = CSS.indexOf(`\n${selecteur}{`)
  return debut < 0 ? '' : CSS.slice(CSS.indexOf('{', debut) + 1, CSS.indexOf('}', debut))
}

const JOURS = ['2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-14', '2026-12-15']
const feuille = (id, date, periode) => ({ id, date, periode, periode_libelle: periode === 'MATIN' ? 'Matin' : 'Après-midi',
  heure_debut: periode === 'MATIN' ? '9h00' : '13h30', heure_fin: periode === 'MATIN' ? '12h30' : '17h00', statut: 'A_VENIR',
  attendus: 2, signes: 0, formateur: 'Nadia Benali' })
const FEUILLES = JOURS.flatMap((d, i) => [feuille(2 * i + 1, d, 'MATIN'), feuille(2 * i + 2, d, 'APRES_MIDI')])

function afficher(feuilles = FEUILLES) {
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ aujourd_hui: '2026-12-07', feuilles }) })))
  render(<MemoryRouter><OngletEmargement session={{ id: 5 }} /></MemoryRouter>)
}
const jours = () => screen.queryAllByRole('heading', { level: 3 }).map((h) => h.textContent)
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe('« À venir » : prochain jour, puis « Voir plus »', () => {
  it('seulement le prochain jour (matin et après-midi), puis « 1 jour sur 6 » et « Voir plus »', async () => {
    afficher()
    expect(await screen.findByRole('tab', { name: /À venir/ })).toHaveProperty('ariaSelected', 'true')
    expect(jours()).toEqual(['Mardi 8 décembre'])
    expect(screen.getAllByRole('article').map((a) => a.getAttribute('aria-label')))
      .toEqual(['Matin 9 h 00 – 12 h 30', 'Après-midi 13 h 30 – 17 h 00'])
    expect(screen.getByText('1 jour sur 6')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Voir plus' }).querySelector('path').getAttribute('d')).toBe('M6 9l6 6 6-6')
  })

  it('« Voir plus » ajoute 3 jours ; tout affiché : « Voir moins » revient au prochain jour', async () => {
    afficher()
    fireEvent.click(await screen.findByRole('button', { name: 'Voir plus' }))
    expect(jours()).toHaveLength(4)
    expect(screen.getByText('4 jours sur 6')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Voir plus' }))
    expect(jours()).toHaveLength(6)
    expect(screen.getByText('6 jours sur 6')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Voir moins' }))
    expect(jours()).toEqual(['Mardi 8 décembre'])
  })

  it('un seul jour à venir : ni texte ni bouton', async () => {
    afficher(FEUILLES.slice(0, 2))
    await screen.findByRole('tab', { name: /À venir/ })
    expect(screen.queryByRole('button', { name: /Voir/ })).toBeNull()
    expect(screen.queryByText(/jour sur/)).toBeNull()
  })

  it('texte et règles du nombre de jours', () => {
    expect(texteJours(1, 6)).toBe('1 jour sur 6')
    expect(texteJours(4, 6)).toBe('4 jours sur 6')
    expect(joursAffiches(['a', 'b', 'c'], 0)).toEqual(['a'])
    expect(joursAffiches(['a', 'b', 'c'], 7)).toEqual(['a', 'b', 'c'])
  })

  it('styles : trait fin, aligné à droite, texte gris, bouton discret couleur principale, fond teinté au survol', () => {
    expect(regle('.em-plus')).toContain('justify-content:flex-end')
    expect(regle('.em-plus')).toContain('border-top:1px solid var(--line)')
    expect(regle('.em-plus-info')).toContain('color:var(--ink-3)')
    expect(regle('.em-plus-b')).toContain('color:var(--brand-text)')
    expect(regle('.em-plus-b')).toContain('border:1px solid var(--line)')
    expect(regle('.em-plus-b:hover')).toContain('background:var(--brand-soft)')
  })
})
