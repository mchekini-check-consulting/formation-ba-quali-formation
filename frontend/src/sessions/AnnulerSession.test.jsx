import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { routes } from '../App'
import { avancement, classeAvancement, nombresOnglets, sessionsOnglet } from './listeSessions'
import {
  cochesInitiales, commencee, corpsAnnulation, estAnnulee, messageAnnulation, texteEnvois, titreBandeau,
} from './regleAnnulation'
import { classeStatut, enteteDestinataires, etatDestinataire, etatEnvoi } from './regleEnvoi'

// SCRUM-32 « Annuler une session » (maquettes 32_1 à 32_5) : session Excel avancé du 11/01/2027 au 12/01/2027,
// aujourd'hui 08/12/2026 10:00
const FICHE = {
  id: 5, formation_intitule: 'Excel avancé', date_debut: '2027-01-11', date_fin: '2027-01-12', modalite: 'PRESENTIEL',
  lieu: 'Lyon', nombre_places: 8, formateurs: [{ id: 9, prenom: 'Nadia', nom: 'Haddad' }], entreprises: ['Atelier Leroy'],
  nombre_apprenants: 2, nombre_formateurs: 1, nombre_entreprises: 1, nombre_jours: 2, statut: 'PREVUE', date_annulation: null,
}
const ANNULEE = { ...FICHE, statut: 'ANNULEE', date_annulation: '2026-12-08' }
const APERCU = {
  annulable: true, motif: '', envois: 2,
  destinataires: {
    apprenants: [{ id: 1, nom: 'Lucie Bernard', email: 'lucie@exemple.fr' }, { id: 2, nom: 'Paul Martin', email: 'paul@exemple.fr' }],
    entreprises: [{ id: 7, nom: 'Atelier Leroy', email: 'contact@leroy.fr' }],
    formateurs: [{ id: 9, nom: 'Nadia Haddad', email: '' }],
  },
}
const envoi = (id, nom, date, extra = {}) => ({
  id, date, heure: '09:00', mode: 'AUTOMATIQUE', statut: 'PROGRAMME', depart: null, echecs: 0, motif_blocage: '',
  code_plan: '', nom_plan: '', attente: '', elements: [{ type: 'DOCUMENT', reference: 'X', nom }],
  destinataires: [{ categorie: 'APPRENANT', id: 1, nom: 'Lucie Bernard', email: 'lucie@exemple.fr' }], ...extra,
})
const ENVOIS = [
  envoi(1, 'Programme de la formation', '2026-12-07', { statut: 'ENVOYE', depart: { date: '2026-12-07', heure: '09:00' } }),
  envoi(2, 'Convention de formation', '2026-12-21'),
  envoi(3, 'Convocation', '2027-01-04', { code_plan: 'CONVOCATION', nom_plan: 'Convocation', attente: 'DOCUMENT', elements: [] }),
]
const ENVOIS_ANNULES = [
  ENVOIS[0], { ...ENVOIS[1], statut: 'ANNULE' }, { ...ENVOIS[2], statut: 'ANNULE' },
  envoi(4, '', '2026-12-08', { statut: 'ENVOYE', depart: { date: '2026-12-08', heure: '10:00' }, elements: [],
    nom_plan: 'Annulation de la session', annulation_session: true }),
  envoi(5, 'Convention de formation', '2026-12-07', { statut: 'ENVOYE', depart: { date: '2026-12-07', heure: '09:00' }, echecs: 1,
    destinataires: [{ categorie: 'ENTREPRISE', id: 7, nom: 'DURAND', email: 'rh@durand.fr' }] }),
]
const ok = (json, status = 200) => ({ ok: status < 400, status, json: async () => json })

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-08T10:00:00+01:00') }) })
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers() })

function simulerBackend({ fiche = FICHE, annulation = null } = {}) {
  let courante = fiche
  const fetchMock = vi.fn(async (url, options = {}) => {
    if (url.endsWith('/auth/moi')) return ok({ id: 1, email: 'camille@organisme.fr' })
    if (url.endsWith('/sessions/5/')) return ok(courante)
    if (url.endsWith('/sessions/5/annulation')) return ok(APERCU)
    if (url.endsWith('/sessions/5/annuler')) {
      if (annulation) return annulation
      courante = ANNULEE
      return ok({ annules: 2, email: JSON.parse(options.body).prevenir ? { envoyes: 3, echecs: 1, motif: '' } : null, session: ANNULEE })
    }
    if (url.endsWith('/sessions/5/envois/')) return ok({ envois: courante.statut === 'ANNULEE' ? ENVOIS_ANNULES : ENVOIS })
    if (url.endsWith('/sessions/5/apprenants/')) {
      return ok({ nombre_places: 8, apprenants: [{ id: 1, prenom: 'Lucie', nom: 'Bernard', email: 'l@exemple.fr', statut: 'SALARIE', entreprise: 'Atelier Leroy', poste: '' }] })
    }
    if (url.endsWith('/sessions/5/envois/2/destinataires/')) {
      return ok({ envoi: { id: 2, date: '2026-12-21', heure: '09:00', statut: 'ANNULE', motif_non_envoi: '' }, destinataires: [
        { id: 20, categorie: 'APPRENANT', nom: 'Lucie Bernard', interlocuteur: '', etat: 'ANNULE', email: '', envoye: null,
          motif: '', documents: [], questionnaires: [] }] })
    }
    if (url.endsWith('/sessions/5/envois/5/destinataires/')) {
      return ok({ envoi: { id: 5, date: '2026-12-07', heure: '09:00', statut: 'ENVOYE', motif_non_envoi: '' }, destinataires: [
        { id: 50, categorie: 'ENTREPRISE', nom: 'DURAND', interlocuteur: '', etat: 'ECHEC', email: 'rh@durand.fr',
          envoye: null, motif: 'Adresse introuvable', documents: [], questionnaires: [] },
        { id: 51, categorie: 'APPRENANT', nom: 'Marc Petit', interlocuteur: '', etat: 'A_ENVOYER', email: 'marc@exemple.fr',
          envoye: null, motif: '', documents: [], questionnaires: [] }] })
    }
    if (url.endsWith('/sessions/5/emargement/')) {
      return ok({ aujourd_hui: '2026-12-08', feuilles: [{ id: 3, date: '2027-01-11', periode: 'MATIN', periode_libelle: 'Matin',
        heure_debut: '9h00', heure_fin: '12h30', statut: 'A_VENIR', attendus: 2, signes: 0, formateur: 'Nadia Haddad' }] })
    }
    if (url.endsWith('/sessions/5/entreprises/')) return ok({ entreprises: [] })
    if (url.endsWith('/sessions/5/formateurs/')) return ok({ formateurs: [{ id: 9, prenom: 'Nadia', nom: 'Haddad', email: 'n@exemple.fr' }] })
    return ok([])
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

async function ouvrirFiche(options) {
  const fetchMock = simulerBackend(options)
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/sessions/5'] })} />)
  await screen.findByRole('heading', { level: 1, name: /Excel avancé/ })
  return fetchMock
}

const ouvrirMenu = () => fireEvent.click(screen.getByRole('button', { name: 'Autres actions sur la session' }))
const appelsAnnuler = (fetchMock) => fetchMock.mock.calls.filter(([url]) => url.endsWith('/annuler'))

describe('Annuler une session (SCRUM-32)', () => {
  it('menu « ⋯ » -> avertissement ; CA1 : « Retour » n’annule rien', async () => {
    const fetchMock = await ouvrirFiche()
    ouvrirMenu()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Annuler la session' }))
    const fenetre = await screen.findByRole('dialog', { name: 'Annuler la session « Excel avancé » ?' })
    expect(await within(fenetre).findByText('2 envois non partis seront annulés.')).toBeTruthy()
    expect(within(fenetre).getByText('Vous êtes sur le point d’annuler cette session du 11/01/2027 au 12/01/2027.')).toBeTruthy()
    expect(within(fenetre).getByRole('checkbox', { name: /Prévenir par e-mail/ }).checked).toBe(false)
    expect(within(fenetre).queryByText('Lucie Bernard')).toBeNull()
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Retour' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(appelsAnnuler(fetchMock)).toHaveLength(0)
  })

  it('CA2 et CA5 : annulation confirmée -> « Annulée », fiche en lecture seule, envois annulés barrés', async () => {
    const fetchMock = await ouvrirFiche()
    fireEvent.click(screen.getByRole('tab', { name: /Documents/ }))
    expect(await screen.findByText('Envois programmés')).toBeTruthy()
    ouvrirMenu()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Annuler la session' }))
    const fenetre = await screen.findByRole('dialog', { name: /Annuler la session/ })
    await within(fenetre).findByText('2 envois non partis seront annulés.')
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Annuler la session' }))
    expect(await screen.findByText('La session « Excel avancé » est annulée : 2 envois annulés.')).toBeTruthy()
    expect(JSON.parse(appelsAnnuler(fetchMock)[0][1].body)).toEqual({ prevenir: false, destinataires: [] })
    // En-tête : badge, ni « Modifier la session » ni menu « ⋯ »
    expect(screen.getByText('Annulée', { selector: '.fs-badge-annulee' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Modifier la session' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Autres actions sur la session' })).toBeNull()
    // Documents : bandeau, titre « Envois », ni ajout ni action ; envois annulés barrés ; e-mail d'annulation : seulement
    // dans « Suivi des envois » (SCRUM-285)
    expect((await screen.findByRole('note')).textContent)
      .toBe('Session annulée le 08/12/2026. La fiche est en lecture seule. Aucun envoi ne partira.')
    expect(await screen.findByRole('heading', { name: /^Envois · \d envois?$/ })).toBeTruthy()
    expect(screen.queryByRole('button', { name: '+ Ajouter un document' })).toBeNull()
    expect(screen.queryByRole('button', { name: /^Modifier l’envoi/ })).toBeNull()
    expect(screen.queryByText(/attend son document/)).toBeNull()
    expect(screen.getAllByText('Annulé')).toHaveLength(2)
    expect(screen.getByText('Convocation').closest('.te-noms').className).toContain('te-barre')
    expect(screen.getByText('Programme de la formation').closest('.te-noms').className).not.toContain('te-barre')
    expect(screen.queryByText('Annulation de la session')).toBeNull()
  })

  it('CA6 : « Prévenir par e-mail » : trois groupes cochés, seuls les cochés sont envoyés', async () => {
    const fetchMock = await ouvrirFiche()
    ouvrirMenu()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Annuler la session' }))
    const fenetre = await screen.findByRole('dialog', { name: /Annuler la session/ })
    fireEvent.click(await within(fenetre).findByRole('checkbox', { name: /Prévenir par e-mail/ }))
    expect(within(fenetre).getAllByRole('group').map((g) => g.querySelector('legend').textContent))
      .toEqual(['Apprenants', 'Entreprises', 'Formateurs'])
    expect(within(fenetre).getByText('Aucune adresse e-mail')).toBeTruthy() // formateur sans adresse
    fireEvent.click(within(fenetre).getByRole('checkbox', { name: /Paul Martin/ }))
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Annuler la session' }))
    expect(await screen.findByText(
      'La session « Excel avancé » est annulée : 2 envois annulés. E-mail d’annulation envoyé à 3 destinataires (1 échec).',
    )).toBeTruthy()
    expect(JSON.parse(appelsAnnuler(fetchMock)[0][1].body)).toEqual({ prevenir: true, destinataires: [
      { categorie: 'APPRENANT', id: 1 }, { categorie: 'ENTREPRISE', id: 7 }, { categorie: 'FORMATEUR', id: 9 }] })
  })

  it('tous décochés : « Annuler la session » grisé ; refus du serveur affiché dans la fenêtre', async () => {
    await ouvrirFiche({ annulation: ok({ code: 'SESSION_COMMENCEE', detail: 'Impossible : la session a commencé.' }, 409) })
    ouvrirMenu()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Annuler la session' }))
    const fenetre = await screen.findByRole('dialog', { name: /Annuler la session/ })
    fireEvent.click(await within(fenetre).findByRole('checkbox', { name: /Prévenir par e-mail/ }))
    for (const nom of ['Lucie Bernard', 'Paul Martin', 'Atelier Leroy', 'Nadia Haddad']) {
      fireEvent.click(within(fenetre).getByRole('checkbox', { name: new RegExp(nom) }))
    }
    expect(within(fenetre).getByRole('button', { name: 'Annuler la session' }).disabled).toBe(true)
    expect(within(fenetre).getByText('Cochez au moins un destinataire, ou décochez « Prévenir par e-mail ».')).toBeTruthy()
    fireEvent.click(within(fenetre).getByRole('checkbox', { name: /Prévenir par e-mail/ }))
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Annuler la session' }))
    expect((await within(fenetre).findByRole('alert')).textContent).toBe('Impossible : la session a commencé.')
  })

  it('CA4 : session commencée -> « Annuler la session » grisé avec la raison', async () => {
    await ouvrirFiche({ fiche: { ...FICHE, date_debut: '2026-12-07', date_fin: '2026-12-09' } })
    ouvrirMenu()
    const action = screen.getByRole('menuitem', { name: 'Annuler la session' })
    expect(action.disabled).toBe(true)
    expect(screen.getByText('Impossible : la session a commencé.')).toBeTruthy()
    fireEvent.keyDown(document, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
  })

  it('CA5 : session annulée : fenêtre « Destinataires » consultable, sans Renvoyer, Corriger l’adresse ni Envoyer', async () => {
    // KO qualif session 33 : Convention de formation, 1 échec DURAND
    const fetchMock = await ouvrirFiche({ fiche: ANNULEE })
    fireEvent.click(screen.getByRole('tab', { name: /Documents/ }))
    fireEvent.click(await screen.findByRole('button', { name: /1 échec/ }))
    const fenetre = await screen.findByRole('dialog')
    expect(await within(fenetre).findByText('DURAND')).toBeTruthy()
    expect(within(fenetre).getByText('1 échec d’envoi')).toBeTruthy() // les échecs restent visibles
    expect(within(fenetre).getByText('Marc Petit')).toBeTruthy()
    for (const nom of [/^Renvoyer/, /Corriger l’adresse/, /^Envoyer/]) {
      expect(within(fenetre).queryByRole('button', { name: nom })).toBeNull()
    }
    expect(fetchMock.mock.calls.some(([, o]) => o?.method === 'POST')).toBe(false)
  })

  it('fenêtre « Destinataires » d’un envoi annulé : « Annulé » pour chaque destinataire', async () => {
    // KO qualif session 33 : « Programmé le 17/12 à 09 h 00 » affiché sur un envoi annulé
    await ouvrirFiche({ fiche: ANNULEE })
    fireEvent.click(screen.getByRole('tab', { name: /Documents/ }))
    const carte = (await screen.findByText('Convention de formation', { selector: '.te-barre .te-document' })).closest('li')
    fireEvent.click(within(carte).getByRole('button', { name: /Apprenants/ }))
    const fenetre = await screen.findByRole('dialog')
    expect(await within(fenetre).findByText('Lucie Bernard')).toBeTruthy()
    expect(within(fenetre).getByText('Annulé').className).toContain('fdd-annule')
    expect(within(fenetre).queryByText(/Programmé le/)).toBeNull()
  })

  it('CA5 : session annulée ouverte : Apprenants, Formateurs, Entreprises sans action, bandeau', async () => {
    await ouvrirFiche({ fiche: ANNULEE })
    fireEvent.click(screen.getByRole('tab', { name: /Apprenants/ }))
    await screen.findByText('Lucie Bernard')
    expect(screen.getByRole('note').textContent).toContain('Session annulée le 08/12/2026.')
    expect(screen.queryByRole('button', { name: /Ajouter des apprenants/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /Actions pour/ })).toBeNull()
    fireEvent.click(screen.getByRole('tab', { name: /Formateurs/ }))
    await screen.findByText('Nadia Haddad')
    expect(screen.queryByRole('button', { name: /Ajouter des formateurs/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /Actions pour/ })).toBeNull()
    fireEvent.click(screen.getByRole('tab', { name: /Entreprises/ }))
    await screen.findByRole('region', { name: /^Entreprises clientes/ })
    expect(screen.queryByRole('button', { name: /Nouvelle entreprise cliente/ })).toBeNull()
    fireEvent.click(screen.getByRole('tab', { name: 'Émargement' }))
    await screen.findByText('2 apprenants attendus')
    expect(screen.queryByRole('button', { name: 'Ouvrir' })).toBeNull() // émargement : lecture seule
    fireEvent.click(screen.getByRole('tab', { name: /Questionnaires/ }))
    expect(await screen.findByText('Aucun questionnaire envoyé ni programmé pour cette session.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: '+ Ajouter un questionnaire' })).toBeNull()
  })
})

describe('Règles SCRUM-32', () => {
  it('états, textes et corps', () => {
    expect(estAnnulee(ANNULEE)).toBe(true)
    expect(estAnnulee(null)).toBe(false)
    expect(commencee(FICHE, '2027-01-10')).toBe(false)
    expect(commencee(FICHE, '2027-01-11')).toBe(true)
    expect(texteEnvois(0)).toBe('Aucun envoi non parti à annuler.')
    expect(texteEnvois(1)).toBe('1 envoi non parti sera annulé.')
    expect(titreBandeau({ date_annulation: null })).toBe('Session annulée.')
    const coches = cochesInitiales(APERCU.destinataires)
    expect(Object.keys(coches)).toEqual(['APPRENANT-1', 'APPRENANT-2', 'ENTREPRISE-7', 'FORMATEUR-9'])
    expect(corpsAnnulation(false, APERCU.destinataires, coches)).toEqual({ prevenir: false, destinataires: [] })
    expect(messageAnnulation(FICHE, { annules: 0, email: null })).toBe('La session « Excel avancé » est annulée.')
    expect(messageAnnulation(FICHE, { annules: 1, email: { envoyes: 1, echecs: 0, motif: '' } }))
      .toBe('La session « Excel avancé » est annulée : 1 envoi annulé. E-mail d’annulation envoyé à 1 destinataire.')
    expect(messageAnnulation(FICHE, { annules: 0, email: { envoyes: 0, echecs: 0, motif: 'Adresse absente.' } }))
      .toBe('La session « Excel avancé » est annulée. L’e-mail d’annulation n’est pas parti : Adresse absente.')
    expect(avancement(ANNULEE, '2026-12-08')).toBe('Annulée')
    expect(classeAvancement(ANNULEE, '2026-12-08')).toBe('sp-avancement annulee')
    expect(classeAvancement(FICHE, '2027-01-11')).toBe('sp-avancement en-cours')
    expect(classeAvancement(FICHE, '2026-12-08')).toBe('sp-avancement')
    expect(classeStatut(etatEnvoi({ statut: 'ANNULE' }))).toBe('fe-annule')
    expect(etatDestinataire({ etat: 'ANNULE' }, ENVOIS[1])).toBe('Annulé')
    expect(etatDestinataire({ etat: 'PROGRAMME' }, ENVOIS[1])).toBe('Programmé le 21/12 à 09 h 00')
    expect(classeStatut(etatEnvoi(ENVOIS[0]))).toBe('fe-envoye')
    expect(classeStatut(etatEnvoi({ statut: 'NON_ENVOYE', motif_non_envoi: 'Refus' }))).toBe('fe-non-envoye')
  })

  it('liste des sessions : une session annulée n’est que dans « Toutes », même une fois ses dates passées', () => {
    const aVenir = { ...FICHE, id: 1 }
    const passee = { ...FICHE, id: 2, date_debut: '2026-11-02', date_fin: '2026-11-03' }
    const annulees = [{ ...ANNULEE, id: 3 }, { ...ANNULEE, id: 4, date_debut: '2026-11-02', date_fin: '2026-11-03' }]
    const sessions = [aVenir, passee, ...annulees]
    expect(nombresOnglets(sessions, '2026-12-08')).toEqual({ toutes: 3, 'en-cours': 0, 'a-venir': 1, passees: 1 })
    expect(sessionsOnglet(sessions, 'toutes', '2026-12-08').map((x) => x.id)).toEqual([4, 1, 3])
    expect(sessionsOnglet(sessions, 'a-venir', '2026-12-08').map((x) => x.id)).toEqual([1])
    expect(sessionsOnglet(sessions, 'passees', '2026-12-08').map((x) => x.id)).toEqual([2])
    expect(sessionsOnglet([{ ...ANNULEE, date_debut: '2026-12-08' }], 'en-cours', '2026-12-08')).toEqual([])
  })

  it('fenêtre Destinataires : en-tête de l’e-mail d’annulation et d’un envoi sans élément', () => {
    expect(enteteDestinataires(ENVOIS_ANNULES[3], 'Formateurs')).toBe('Annulation de la session · 08/12/2026 à 09:00')
    expect(enteteDestinataires(ENVOIS[1], 'Apprenants')).toBe('Apprenants · Convention de formation · 21/12/2026 à 09:00')
    expect(enteteDestinataires(ENVOIS[2], 'Apprenants')).toBe('Apprenants · Convocation · 04/01/2027 à 09:00')
    expect(enteteDestinataires({ ...ENVOIS[2], nom_plan: '' }, 'Apprenants')).toBe('Apprenants · Envoi · 04/01/2027 à 09:00')
  })
})
