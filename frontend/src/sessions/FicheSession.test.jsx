import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { routes } from '../App'
import { calendrierApercu, datesEtLieu, heuresFr, indicateursApercu, lieuApercu, pastillesEnTete } from './regleFiche'

// SCRUM-168 « Naviguer dans la fiche session » : GET /sessions/<id>/ simulé, compte connecté
const EXCEL = {
  id: 5, formation_intitule: 'Excel avancé', date_debut: '2026-12-03', date_fin: '2026-12-05', modalite: 'PRESENTIEL',
  lieu: 'Lyon', lien_classe_virtuelle: '', duree_heures: 21, nombre_places: 8, formateurs: [{ id: 1, prenom: 'Nadia', nom: 'Haddad' }],
  entreprises: ['Atelier Leroy', 'Société Durand'],
  nombre_apprenants: 3, nombre_formateurs: 1, nombre_entreprises: 2, nombre_jours: 3,
}
const AGILE = {
  ...EXCEL, id: 6, formation_intitule: 'Gestion de projet agile', date_debut: '2026-12-10', date_fin: '2026-12-10',
  modalite: 'DISTANCIEL', lieu: '', lien_classe_virtuelle: 'https://visio.exemple.fr/agile', duree_heures: 7, nombre_places: 6, formateurs: [{ id: 2, prenom: 'Paul', nom: 'Durand' }],
  entreprises: [], nombre_apprenants: 2, nombre_entreprises: 0, nombre_jours: 1,
}
const ok = (json, status = 200) => ({ ok: status < 400, status, json: async () => json })

function simulerBackend() {
  const fetchMock = vi.fn(async (url) => {
    if (url.endsWith('/auth/moi')) return ok({ id: 1, email: 'camille@organisme.fr' })
    if (url.endsWith('/sessions/5/')) return ok(EXCEL)
    if (url.endsWith('/sessions/6/')) return ok(AGILE)
    if (url.endsWith('/sessions/99/')) return ok({ code: 'SESSION_INTROUVABLE', detail: 'Session introuvable' }, 404)
    if (url.endsWith('/sessions/7/')) return ok({}, 500)
    if (url.endsWith('/sessions/')) {
      return ok([{ id: 5, formation_intitule: 'Excel avancé', date_debut: '2026-12-03', date_fin: '2026-12-05', modalite: 'PRESENTIEL',
        lieu: 'Lyon', nombre_places: 8, nombre_apprenants: 3, formateurs_noms: [{ id: 1, prenom: 'Nadia', nom: 'Haddad' }] }])
    }
    return ok([])
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers() })

function afficher(adresse) {
  simulerBackend()
  const router = createMemoryRouter(routes, { initialEntries: [adresse] })
  render(<RouterProvider router={router} />)
  return router
}
const onglets = () => screen.getAllByRole('tab').map((t) => t.textContent)
const infosBandeau = () => [...document.querySelectorAll('.fs-infos > li')].map((e) => e.textContent)
const actif = () => screen.getAllByRole('tab').filter((t) => t.getAttribute('aria-selected') === 'true').map((t) => t.textContent)

describe('Fiche d’une session (SCRUM-168)', () => {
  it('CA1 : un clic sur une ligne de la liste ouvre la fiche, onglet « Aperçu » ouvert', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-28T10:00:00+01:00') }) // session à venir (SCRUM-167)
    const router = afficher('/sessions')
    const cellule = await screen.findByText('Lyon')
    fireEvent.click(cellule)
    await waitFor(() => expect(router.state.location.pathname).toBe('/sessions/5'))
    expect(await screen.findByRole('heading', { level: 1, name: 'Excel avancé' })).toBeTruthy()
    expect(actif()).toEqual(['Aperçu'])
  })

  it('le lien du nom de la formation ouvre aussi la fiche (clavier)', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-28T10:00:00+01:00') })
    const router = afficher('/sessions')
    fireEvent.click(await screen.findByRole('link', { name: 'Excel avancé' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/sessions/5'))
  })

  it('CA2 (maquette L3) : en-tête (titre, dates, modalité et lieu, inscrits, formateurs, entreprises) ; 11 onglets sans nombre, dans l’ordre (SCRUM-287 : Facturation en dernier)', async () => {
    afficher('/sessions/5')
    await screen.findByRole('heading', { level: 1, name: 'Excel avancé' })
    expect(infosBandeau()).toEqual(['Du 03/12/2026 au 05/12/2026', 'Présentiel · Lyon', '3 / 8 inscrits', 'Nadia Haddad', 'Atelier Leroy, Société Durand'])
    expect(onglets()).toEqual(['Aperçu', 'Apprenants', 'Formateurs', 'Entreprises', 'Planning', 'Émargement',
      'Documents', 'Questionnaires', 'Quiz', 'Suivi des envois', 'Facturation'])
    expect(screen.getByRole('tablist', { name: 'Session' })).toBeTruthy()
    expect(actif()).toEqual(['Aperçu'])
    expect(screen.getByRole('button', { name: /Modifier la session/ })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Autres actions sur la session' })).toBeTruthy()
  })

  it('CA3 : session en distanciel, apprenants sans entreprise : « Distanciel » et rien à la place des entreprises', async () => {
    afficher('/sessions/6')
    await screen.findByRole('heading', { level: 1, name: 'Gestion de projet agile' })
    expect(infosBandeau()).toEqual(['Du 10/12/2026 au 10/12/2026', 'Distanciel', '2 / 6 inscrits', 'Paul Durand'])
  })

  it('CA4 : un clic sur un onglet le rend actif, sans recharger la page ; Suivi des envois (SCRUM-285) : consultation seule', async () => {
    afficher('/sessions/5')
    await screen.findByRole('heading', { level: 1, name: 'Excel avancé' })
    // Seules les lectures de la session comptent : la cloche des notifications (en-tête) se charge à part et peut
    // arriver après le titre sur une machine lente
    const appelsSession = () => fetch.mock.calls.filter(([url]) => url.endsWith('/sessions/5/')).length
    const appels = appelsSession()
    for (const nom of [/Suivi des envois/]) {
      const onglet = screen.getByRole('tab', { name: nom })
      fireEvent.click(onglet)
      expect(onglet.getAttribute('aria-selected')).toBe('true')
      expect(onglet.className).toContain('actif')
      expect(screen.getAllByRole('tab').filter((t) => t.getAttribute('aria-selected') === 'true')).toHaveLength(1)
      expect(screen.getByRole('tabpanel').textContent).toContain('Consultation seule. Cliquez sur un envoi pour voir ses destinataires.')
    }
    fireEvent.click(screen.getByRole('tab', { name: 'Aperçu' }))
    expect(within(screen.getByRole('tabpanel')).getByRole('region', { name: 'Où en est la session' })).toBeTruthy()
    expect(appelsSession()).toBe(appels) // rien n'est rechargé
  })

  it('CA5 : le lien « ‹ Sessions » de l’en-tête revient à la liste des sessions', async () => {
    const router = afficher('/sessions/5')
    await screen.findByRole('heading', { level: 1, name: 'Excel avancé' })
    expect(document.querySelector('.fs-bandeau .fs-petit-titre').textContent).toBe('Session')
    fireEvent.click(within(document.querySelector('.fs-bandeau')).getByRole('link', { name: 'Sessions' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/sessions'))
  })

  it('CA6 : session inexistante ou d’un autre centre : « Session introuvable », lien de retour, pas d’onglets', async () => {
    afficher('/sessions/99')
    expect(await screen.findByText('Session introuvable')).toBeTruthy()
    expect(screen.getByRole('link', { name: '‹ Sessions' })).toBeTruthy()
    expect(screen.queryByRole('tab')).toBeNull()
  })

  // SCRUM-263 : l'onglet Émargement est revenu, juste après Planning (RG-E47)
  it('CA7 : l’onglet Participants et la liste des documents de l’ancienne page n’apparaissent plus', async () => {
    afficher('/sessions/5')
    await screen.findByRole('heading', { level: 1, name: 'Excel avancé' })
    expect(screen.queryByRole('tab', { name: 'Participants' })).toBeNull()
    expect(screen.queryByRole('table', { name: 'Documents de la session' })).toBeNull()
    expect(screen.queryByText('Modèle utilisé')).toBeNull()
    expect(fetch.mock.calls.some(([u]) => u.includes('/documents/'))).toBe(false)
  })

  it('autre erreur du serveur : message d’erreur de chargement', async () => {
    afficher('/sessions/7')
    await waitFor(() => expect(screen.queryByText('Chargement de la session…')).toBeNull())
    expect(screen.queryByText('Session introuvable')).toBeNull()
    expect(screen.getByRole('link', { name: '‹ Sessions' })).toBeTruthy()
    // Erreur du serveur (500) : message juste, pas « Certaines informations sont invalides. »
    expect(screen.getByRole('alert').textContent).toBe('Une erreur est survenue. Rechargez la page.')
  })
})

describe('Onglet Aperçu (SCRUM-231, maquette L3)', () => {
  const panneau = () => screen.getByRole('tabpanel')
  const pastilles = () => [...panneau().querySelectorAll('.fa-pastille')].map((e) => e.textContent)
  const info = (titre) => [...panneau().querySelectorAll('.fa-info')].find((c) => c.querySelector('dt').textContent === titre)
  const valeur = (titre) => info(titre).querySelector('dd').textContent

  it('« Où en est la session ? » : « 3 / 8 inscrits », « 5 places restantes », « 21 h sur 3 jours », « 38 % rempli », calendrier', async () => {
    afficher('/sessions/5')
    await screen.findByRole('heading', { level: 1, name: 'Excel avancé' })
    const resume = within(panneau()).getByRole('region', { name: 'Où en est la session' })
    expect(within(resume).getByRole('heading', { level: 2, name: 'Où en est la session ?' })).toBeTruthy()
    expect(pastilles()).toEqual(['3 / 8inscrits', '5places restantes', '21 hsur 3 jours'])
    expect(within(resume).getByRole('img', { name: '3 inscrits sur 8 places' }).firstChild.style.width).toBe('38%')
    expect(resume.querySelector('.fa-pourcentage').textContent).toBe('38 % rempli')
    // Calendrier décoratif (caché aux lecteurs d'écran) : jours du planning, sinon jours ouvrés (jeudi 3, vendredi 4)
    const calendrier = resume.querySelector('.fa-calendrier')
    expect(calendrier.getAttribute('aria-hidden')).toBe('true')
    expect(calendrier.textContent).toBe('DÉCEMBRE 2026JEU03VEN04')
    // Pas de carte « Documents générés » ni « Formateurs »
    expect(within(panneau()).queryByRole('region', { name: /Documents|Formateurs/ })).toBeNull()
  })

  it('bloc Informations : Formation, Dates, Modalité, Lieu, Entreprises ; ni durée ni formateur ; aucun bouton d’action', async () => {
    afficher('/sessions/5')
    await screen.findByRole('heading', { level: 1, name: 'Excel avancé' })
    expect([...panneau().querySelectorAll('dt')].map((e) => e.textContent)).toEqual(['Formation', 'Dates', 'Modalité', 'Lieu', 'Entreprises'])
    expect(valeur('Formation')).toBe('Excel avancé')
    expect(valeur('Dates')).toBe('Du 03/12/2026 au 05/12/2026 · 3 jours')
    expect(valeur('Modalité')).toBe('Présentiel')
    expect(valeur('Lieu')).toBe('Lyon')
    expect(valeur('Entreprises')).toBe('Atelier Leroy, Société Durand')
    expect(panneau().querySelector('.fa-grille').textContent).not.toContain('21 h')
    expect(panneau().textContent).not.toContain('Nadia Haddad')
    expect(within(panneau()).getAllByRole('button')).toHaveLength(1) // en-tête du bloc Informations, aucun bouton d'action
  })

  it('distanciel sans entreprise : Lieu = lien cliquable ouvert dans un nouvel onglet, Entreprises « — »', async () => {
    afficher('/sessions/6')
    await screen.findByRole('heading', { level: 1, name: 'Gestion de projet agile' })
    expect(valeur('Modalité')).toBe('Distanciel')
    const lien = within(info('Lieu')).getByRole('link', { name: 'https://visio.exemple.fr/agile' })
    expect([lien.getAttribute('href'), lien.getAttribute('target'), lien.getAttribute('rel')])
      .toEqual(['https://visio.exemple.fr/agile', '_blank', 'noopener noreferrer'])
    expect(valeur('Entreprises')).toBe('—')
    expect(pastilles()[2]).toBe('7 hsur 1 jour')
  })

  it('le bloc Informations est ouvert ; un clic sur son en-tête le replie puis le déplie (bouton : Entrée et Espace au clavier)', async () => {
    afficher('/sessions/5')
    await screen.findByRole('heading', { level: 1, name: 'Excel avancé' })
    const entete = within(panneau()).getByRole('button', { name: /^Informations\s*Les détails de la session/ })
    expect(entete.tagName).toBe('BUTTON')
    expect(entete.closest('h2')).toBeTruthy()
    const grille = document.getElementById(entete.getAttribute('aria-controls'))
    expect([entete.getAttribute('aria-expanded'), grille.hidden]).toEqual(['true', false])
    fireEvent.click(entete)
    expect([entete.getAttribute('aria-expanded'), grille.hidden]).toEqual(['false', true])
    expect(entete.closest('.fa-infos').className).not.toContain('ouvert') // chevron tourné
    fireEvent.click(entete)
    expect([entete.getAttribute('aria-expanded'), grille.hidden]).toEqual(['true', false])
  })
})

describe('Textes de l’en-tête et de l’Aperçu', () => {
  it('mixte avec lieu, sans nombre de places, plusieurs formateurs ; sans formateur ni entreprise', () => {
    const s = { ...EXCEL, modalite: 'MIXTE', nombre_places: null, nombre_apprenants: 1,
      formateurs: [{ prenom: 'Nadia', nom: 'Haddad' }, { prenom: 'Paul', nom: 'Durand' }] }
    expect(datesEtLieu(s)).toBe('Du 03/12/2026 au 05/12/2026 · Mixte · Lyon')
    const textes = (x) => pastillesEnTete(x).map((p) => (p.nombre === undefined ? p.texte : `${p.nombre} ${p.texte}`))
    expect(textes(s)).toEqual(['Du 03/12/2026 au 05/12/2026', 'Mixte · Lyon', '1 inscrit', 'Nadia Haddad, Paul Durand', 'Atelier Leroy, Société Durand'])
    expect(textes({ ...s, formateurs: [], entreprises: [] })).toEqual(['Du 03/12/2026 au 05/12/2026', 'Mixte · Lyon', '1 inscrit', '—'])
    expect(textes({ ...s, nombre_places: 8, nombre_apprenants: 3 })[2]).toBe('3 / 8 inscrits')
  })

  it('sans nombre de places : « 1 », pas de barre, « — » et « pas de limite fixée » ; complet : 0 place restante', () => {
    expect(indicateursApercu({ ...EXCEL, nombre_places: null, nombre_apprenants: 1 })).toEqual({
      inscrits: '1', remplissage: null, restantes: '—', libelleRestantes: 'pas de limite fixée', duree: '21 h', surJours: 'sur 3 jours',
    })
    expect(indicateursApercu({ ...EXCEL, nombre_places: 1, nombre_apprenants: 2 })).toMatchObject({ remplissage: 100, restantes: '0', libelleRestantes: 'place restante' })
  })

  it('durée : « 35 h », « 10,5 h », « — » si non saisie', () => {
    expect([heuresFr(35), heuresFr(10.5), heuresFr('7.50'), heuresFr(null), heuresFr(undefined)]).toEqual(['35 h', '10,5 h', '7,5 h', '—', '—'])
  })

  it('lieu : adresse (présentiel), lien (distanciel), les deux (mixte) ; rien de saisi : vide', () => {
    const lien = 'https://visio.exemple.fr/x'
    expect(lieuApercu({ modalite: 'PRESENTIEL', lieu: 'Lyon', lien_classe_virtuelle: lien })).toEqual({ adresse: 'Lyon', lien: '' })
    expect(lieuApercu({ modalite: 'DISTANCIEL', lieu: 'Lyon', lien_classe_virtuelle: lien })).toEqual({ adresse: '', lien })
    expect(lieuApercu({ modalite: 'MIXTE', lieu: ' Lyon ', lien_classe_virtuelle: lien })).toEqual({ adresse: 'Lyon', lien })
    expect(lieuApercu({ modalite: 'MIXTE' })).toEqual({ adresse: '', lien: '' })
  })
})

describe('Calendrier de l’Aperçu (maquette L3)', () => {
  it('jours du planning (fiche) : en-tête du mois, « LUN » et « 07 » ; sans jours donnés : jours ouvrés du début à la fin', () => {
    const s = { date_debut: '2026-12-07', date_fin: '2026-12-11', jours: ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11'] }
    const c = calendrierApercu(s)
    expect([c.entete, c.plus]).toEqual(['DÉCEMBRE 2026', 0])
    expect(c.cases.map((j) => `${j.jour} ${j.numero}`)).toEqual(['LUN 07', 'MAR 08', 'MER 09', 'JEU 10', 'VEN 11'])
    expect(calendrierApercu({ date_debut: '2026-12-04', date_fin: '2026-12-08' }).cases.map((j) => j.numero)).toEqual(['04', '07', '08'])
  })

  it('sur deux mois : « DÉC. 2026 – JANV. 2027 » ; plus de 10 jours : les 9 premiers puis « +N »', () => {
    const c = calendrierApercu({ date_debut: '2026-12-21', date_fin: '2027-01-08', jours: [] })
    expect(c.entete).toBe('DÉC. 2026 – JANV. 2027')
    expect([c.cases.length, c.plus, c.cases[0].numero]).toEqual([9, 6, '21'])
    expect(calendrierApercu({ date_debut: '2026-12-07', date_fin: '2026-12-18' }).cases).toHaveLength(10) // 10 jours : tous
  })
})
