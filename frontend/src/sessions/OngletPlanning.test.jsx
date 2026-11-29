import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { OngletPlanning } from './OngletPlanning'
import { moisCalendrier } from './regleFiche'

// SCRUM-201 « Consulter le planning jour par jour de la session » (maquette « option C ») : à partir de la fiche
const session = (debut, fin, autres = {}) => ({
  id: 5, formation_intitule: 'Excel avancé', date_debut: debut, date_fin: fin, modalite: 'PRESENTIEL', lieu: 'Lyon',
  heure_debut: null, heure_fin: null, formateurs: [{ id: 1, prenom: 'Nadia', nom: 'Haddad' }], nombre_apprenants: 3, ...autres,
})
const jours = () => within(screen.getByRole('list', { name: 'Jours de la session' })).getAllByRole('listitem')

afterEach(cleanup)

describe('Onglet Planning de la fiche session (SCRUM-201)', () => {
  it('CA1 : session du vendredi au lundi : 4 cartes, week-end compris ; calendrier du mois', () => {
    render(<OngletPlanning session={session('2026-12-04', '2026-12-07')} aujourdhui="2026-11-29" />)
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Planning · 4 jours · du 04/12 au 07/12/2026')
    expect(screen.getByText('Présentiel · Lyon')).toBeTruthy()
    expect(jours().map((j) => j.textContent)).toEqual([
      'Jour 1 · Vendredi 4 déc.Nadia Haddad · 3 apprenants',
      'Jour 2 · Samedi 5 déc.Nadia Haddad · 3 apprenants',
      'Jour 3 · Dimanche 6 déc.Nadia Haddad · 3 apprenants',
      'Jour 4 · Lundi 7 déc.Nadia Haddad · 3 apprenants',
    ])
    const calendrier = screen.getByRole('table', { name: 'Décembre 2026' })
    expect([...calendrier.querySelectorAll('.op-c-session')].map((c) => c.textContent)).toEqual(['4', '5', '6', '7'])
  })

  it('CA2 : session en cours : le jour en cours est mis en évidence, les jours passés sont grisés ; horaires s’ils existent', () => {
    render(<OngletPlanning session={session('2026-11-27', '2026-11-30', { heure_debut: '09:00:00', heure_fin: '17:00:00' })}
      aujourdhui="2026-11-29" />)
    expect(jours().map((j) => j.className)).toEqual(['op-jour op-passe', 'op-jour op-passe', 'op-jour op-aujourdhui', 'op-jour op-a-venir'])
    expect(jours()[2].getAttribute('aria-current')).toBe('date')
    expect(within(jours()[2]).getByText('Aujourd’hui')).toBeTruthy()
    expect(within(jours()[3]).getByText('9:00 – 17:00')).toBeTruthy()
    const calendrier = screen.getByRole('table', { name: 'Novembre 2026' })
    expect(calendrier.querySelector('.op-c-auj').textContent).toBe('29')
  })

  it('calendrier : semaines du lundi au dimanche, un mois par mois concerné', () => {
    const mois = moisCalendrier({ date_debut: '2026-11-30', date_fin: '2026-12-01' }, '2026-11-29')
    expect(mois.map((m) => m.titre)).toEqual(['Novembre 2026', 'Décembre 2026'])
    expect(mois[0].cases.slice(0, 7).map((c) => c?.jour ?? null)).toEqual([null, null, null, null, null, null, 1]) // 1er nov. 2026 : dimanche
  })
})
