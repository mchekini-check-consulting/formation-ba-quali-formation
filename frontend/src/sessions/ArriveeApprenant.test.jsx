import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { routes } from '../App'

// Maquette M1 : plus de bouton « Ajouter des apprenants » dans la fiche ; le panneau est gardé pour resservir ailleurs.
// Ces tests le vérifient toujours, avec l'option qui réaffiche le bouton.
vi.mock('./OngletApprenants', async (importOriginal) => {
  const original = await importOriginal()
  return { ...original, OngletApprenants: (props) => <original.OngletApprenants {...props} ajoutPossible /> }
})
import {
  aussiEnvoye, corpsArrivee, fenetreUtile, infoConventionContrat, lignesArrivee, messageArrivee, messageRetrait,
  noteHistorique, rappelsParApprenant, resumeSelection, texteRappel, textesRetrait, titreRappels,
} from './regleArrivee'

// SCRUM-199 « Apprenant ajouté ou retiré en cours de route » (maquettes 199_1 à 199_6) : session Excel avancé,
// aujourd'hui 07/12/2026 10:00
const FICHE = {
  id: 5, formation_intitule: 'Excel avancé', date_debut: '2026-12-14', date_fin: '2026-12-16', modalite: 'PRESENTIEL',
  lieu: 'Lyon', nombre_places: 8, formateurs: [], entreprises: [], nombre_apprenants: 2, nombre_formateurs: 0,
  nombre_entreprises: 1, nombre_jours: 3,
}
const inscrit = (id, prenom, nom, entreprise = 'Société Durand') => ({
  id, prenom, nom, email: `${prenom.toLowerCase()}@exemple.fr`, statut: 'SALARIE', entreprise, poste: '',
})
const LUCIE = inscrit(1, 'Lucie', 'Bernard')
const PAUL = inscrit(2, 'Paul', 'Martin')
const MARC = { ...inscrit(3, 'Marc', 'Petit'), nombre_sessions: 0 }
const ligne = (id, nom, extra = {}) => ({
  id, nom, date: '2026-12-09', heure: '09:00', mode: 'AUTOMATIQUE', plan: true, questionnaire: false, pour: 'Marc Petit',
  note: '', possible: true, ...extra,
})
const ARRIVEE_PLAN = {
  apprenant: { id: 3, prenom: 'Marc', nom: 'Petit', entreprise: 'DURAND' }, convention_contrat: true, convention_recue: true,
  partis: [
    ligne(10, 'Analyse du besoin', { envoye_le: '2026-11-14', questionnaire: true,
      note: 'Envoyé aux autres avec 1 échec : envoyé quand même à Marc.' }),
    ligne(11, 'Convention de formation', { envoye_le: '2026-11-23', pour: '', possible: false,
      note: 'Déjà reçue par son entreprise DURAND : rien à envoyer.' }),
  ],
  a_envoyer: [],
  a_venir: [ligne(20, 'Test de positionnement', { questionnaire: true }), ligne(21, 'Attestation de fin de formation',
    { date: '2026-12-17' })],
}
const ARRIVEE_MAIN = {
  apprenant: { id: 3, prenom: 'Marc', nom: 'Petit', entreprise: 'DURAND' }, convention_contrat: false, convention_recue: false,
  partis: [],
  a_envoyer: [{ ...ligne(30, 'Programme', { plan: false, envoye_le: '2026-11-19' }), destinataire: 300 }],
  a_venir: [{ ...ligne(31, 'Évaluation des acquis', { plan: false, date: '2026-12-16', heure: '16:30' }), ajoute: true }],
}
const ok = (json, status = 200) => ({ ok: status < 400, status, json: async () => json })

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-07T10:00:00+01:00') }) })
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers() })

function simulerBackend({ arrivee = ARRIVEE_PLAN, envois = [] } = {}) {
  let actuels = [LUCIE, PAUL]
  const fetchMock = vi.fn(async (url, options = {}) => {
    if (url.endsWith('/auth/moi')) return ok({ id: 1, email: 'camille@organisme.fr' })
    if (url.endsWith('/sessions/5/')) return ok(FICHE)
    if (url.endsWith('/sessions/5/apprenants/') && options.method === 'POST') {
      actuels = [...actuels, MARC]
      return ok({ nombre_places: 8, apprenants: actuels, arrivees: [arrivee] }, 201)
    }
    if (url.endsWith('/sessions/5/apprenants/3/envois')) return ok({ recus: 1, ajoutes: 2 })
    if (url.endsWith('/sessions/5/apprenants/3/envois/31/date')) {
      const { date, heure } = JSON.parse(options.body)
      return date === '2026-12-01' ? ok({ code: 'DATE_PASSEE', detail: 'Date passée (serveur).' }, 400) : ok({ id: 99, date, heure })
    }
    if (url.endsWith('/sessions/5/apprenants/2/retrait')) {
      return ok({ envois: 5, supprimes: 1, bloques: 0, recus: 2, entreprise: null })
    }
    if (url.endsWith('/sessions/5/apprenants/2/') && options.method === 'DELETE') {
      actuels = actuels.filter((a) => a.id !== 2)
      return ok({ nombre_places: 8, apprenants: actuels, retrait: { envois: 5, supprimes: 1, bloques: 0, recus: 2, entreprise: null } })
    }
    if (url.endsWith('/sessions/5/apprenants/')) return ok({ nombre_places: 8, apprenants: actuels })
    if (url.includes('/destinataires/300/envoyer')) return ok({ ...envois[0], a_envoyer: [] })
    if (url.endsWith('/envois/30/destinataires/')) {
      return ok({ envoi: { id: 30, date: '2026-11-19', heure: '09:00', statut: 'ENVOYE', motif_non_envoi: '' }, destinataires: [
        { id: 300, categorie: 'APPRENANT', nom: 'Marc Petit', interlocuteur: '', etat: 'A_ENVOYER', email: 'marc@exemple.fr',
          envoye: null, motif: '', documents: [], questionnaires: [] }] })
    }
    if (url.endsWith('/sessions/5/envois/')) return ok({ envois })
    if (url.endsWith('/apprenants/')) return ok([MARC])
    return ok([])
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

async function ouvrirOnglet(nom, options) {
  const fetchMock = simulerBackend(options)
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/sessions/5'] })} />)
  await screen.findByRole('heading', { level: 1, name: 'Excel avancé' })
  fireEvent.click(screen.getByRole('tab', { name: new RegExp(nom) }))
  return fetchMock
}

async function ajouterMarc() {
  await screen.findByRole('heading', { level: 2, name: /Apprenants/ })
  fireEvent.click(screen.getByRole('button', { name: /Ajouter des apprenants/ }))
  fireEvent.click(await screen.findByRole('checkbox'))
  fireEvent.click(screen.getByRole('button', { name: 'Ajouter (1)' }))
}

describe('Apprenant ajouté en cours de route (SCRUM-199)', () => {
  it('CA1 : fenêtre « Que doit recevoir Marc Petit ? » : partis et à venir cochés, Valider', async () => {
    const fetchMock = await ouvrirOnglet('Apprenants')
    await ajouterMarc()
    const fenetre = await screen.findByRole('dialog', { name: 'Que doit recevoir Marc Petit ?' })
    expect(within(fenetre).getByText('3 sur 3 sélectionnés · 1 à envoyer maintenant · 2 à venir')).toBeTruthy()
    expect(within(fenetre).getByRole('note').textContent)
      .toBe('Marc travaille chez DURAND : la convention va à son entreprise (déjà reçue par DURAND) et aucun contrat ne lui est envoyé.')
    expect(within(fenetre).getByRole('checkbox', { name: 'Envoyer Convention de formation à Marc' }).disabled).toBe(true)
    expect(within(fenetre).getByText('Envoyé aux autres avec 1 échec : envoyé quand même à Marc.')).toBeTruthy()
    // CA3 : date changée pour lui -> envoi à part
    fireEvent.click(within(fenetre).getByRole('button', { name: /Changer la date de Attestation de fin de formation/ }))
    const date = screen.getByRole('dialog', { name: 'Date d’envoi · Attestation de fin de formation' })
    fireEvent.change(within(date).getByLabelText('Date d’envoi'), { target: { value: '2026-12-18' } })
    fireEvent.click(within(date).getByRole('button', { name: 'Valider' }))
    expect(within(fenetre).getByText('Envoi à part pour Marc')).toBeTruthy()
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Valider' }))
    await screen.findByText('Marc Petit a reçu 1 document déjà envoyé et fait partie des destinataires des 2 envois à venir.')
    const appel = fetchMock.mock.calls.find(([url]) => url.endsWith('/apprenants/3/envois'))
    expect(JSON.parse(appel[1].body)).toEqual({
      envoyer: [10], a_venir: [{ id: 20, date: '2026-12-09', heure: '09:00' }, { id: 21, date: '2026-12-18', heure: '09:00' }],
    })
  })

  it('« Plus tard » ne fait rien', async () => {
    const fetchMock = await ouvrirOnglet('Apprenants')
    await ajouterMarc()
    const fenetre = await screen.findByRole('dialog', { name: 'Que doit recevoir Marc Petit ?' })
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Tout décocher' }))
    expect(within(fenetre).getByRole('button', { name: 'Valider' }).disabled).toBe(true)
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Plus tard' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(fetchMock.mock.calls.some(([url]) => url.endsWith('/envois'))).toBe(false)
  })

  it('CA2 : envois créés à la main : rappel « À envoyer vous-même » et « Compris »', async () => {
    const envoi = { id: 30, date: '2026-11-19', heure: '09:00', statut: 'ENVOYE', elements: [{ type: 'DOCUMENT', reference: 'PROGRAMME', nom: 'Programme' }] }
    await ouvrirOnglet('Apprenants', { arrivee: ARRIVEE_MAIN, envois: [envoi] })
    await ajouterMarc()
    const fenetre = await screen.findByRole('dialog', { name: 'Marc Petit fait maintenant partie de la session' })
    expect(within(fenetre).getByText('Marc n’a pas reçu 1 document déjà envoyé à ses camarades. Pensez à les lui envoyer.')).toBeTruthy()
    expect(within(fenetre).getByText('Pour : Marc Petit')).toBeTruthy()
    expect(within(fenetre).queryByRole('checkbox')).toBeNull()
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Ouvrir l’envoi' }))
    await screen.findByRole('dialog', { name: /Destinataires/ })
  })

  it('envois créés à la main : date enregistrée dès « Valider » de la petite fenêtre, Échap ne fait que fermer', async () => {
    const fetchMock = await ouvrirOnglet('Apprenants', { arrivee: ARRIVEE_MAIN })
    await ajouterMarc()
    const fenetre = await screen.findByRole('dialog', { name: 'Marc Petit fait maintenant partie de la session' })
    const changerDate = (jour) => {
      fireEvent.click(within(fenetre).getByRole('button', { name: /Changer la date de Évaluation des acquis/ }))
      const date = screen.getByRole('dialog', { name: 'Date d’envoi · Évaluation des acquis' })
      fireEvent.change(within(date).getByLabelText('Date d’envoi'), { target: { value: jour } })
      fireEvent.click(within(date).getByRole('button', { name: 'Valider' }))
      return date
    }
    const appelsDate = () => fetchMock.mock.calls.filter(([url]) => url.endsWith('/envois/31/date'))
    changerDate('2026-12-18')
    await within(fenetre).findByText('Envoi à part pour Marc')
    expect(JSON.parse(appelsDate()[0][1].body)).toEqual({ date: '2026-12-18', heure: '16:30' })
    // date rechangée : nouvel enregistrement (le backend met à jour le même envoi à part)
    changerDate('2026-12-19')
    await within(fenetre).findByText(/19\/12 · 16:30/)
    expect(appelsDate()).toHaveLength(2)
    // refus du serveur : message dans la petite fenêtre, qui reste ouverte
    vi.setSystemTime(new Date('2026-11-30T10:00:00+01:00'))
    const date = changerDate('2026-12-01')
    expect((await within(date).findByRole('alert')).textContent).toBe('Date passée (serveur).')
    fireEvent.click(within(date).getByRole('button', { name: 'Annuler' }))
    // Échap : la fenêtre se ferme, rien d'autre n'est envoyé
    fireEvent.keyDown(document, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(fetchMock.mock.calls.some(([url]) => url.endsWith('/apprenants/3/envois'))).toBe(false)
  })

  it('envois créés à la main : « Compris » ne fait que fermer', async () => {
    const fetchMock = await ouvrirOnglet('Apprenants', { arrivee: ARRIVEE_MAIN })
    await ajouterMarc()
    const fenetre = await screen.findByRole('dialog', { name: 'Marc Petit fait maintenant partie de la session' })
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Compris' }))
    await screen.findByText('Marc Petit fait partie des destinataires de 1 envoi à venir.')
    expect(fetchMock.mock.calls.some(([url]) => url.includes('/apprenants/3/envois'))).toBe(false)
  })

  it('CA6 : aucun envoi : pas de fenêtre', async () => {
    await ouvrirOnglet('Apprenants', { arrivee: { ...ARRIVEE_MAIN, a_envoyer: [], a_venir: [] } })
    await ajouterMarc()
    await waitFor(() => expect(screen.getAllByRole('row')).toHaveLength(4))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('CA5 : retrait annoncé avant, confirmé après', async () => {
    await ouvrirOnglet('Apprenants')
    await screen.findByRole('heading', { level: 2, name: /Apprenants/ })
    fireEvent.click(screen.getByRole('button', { name: 'Actions pour Paul Martin' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Retirer de la session' }))
    const fenetre = screen.getByRole('dialog', { name: 'Retirer Paul Martin de la session ?' })
    await within(fenetre).findByText('les 5 envois à venir')
    expect(within(fenetre).getByText('les 5 envois à venir').parentElement.textContent)
      .toBe('Paul ne recevra pas non plus les 5 envois à venir (plan type et envois créés à la main).')
    expect(within(fenetre).getByText('1 envoi qui n’était que pour Paul sera supprimé.')).toBeTruthy()
    expect(within(fenetre).getByText('Les documents déjà reçus par Paul restent dans l’historique.')).toBeTruthy()
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Retirer' }))
    await screen.findByText('Retrait de la session effectué pour Paul Martin. Les 5 envois à venir ne lui seront pas envoyés.')
    expect(screen.getByText('Les documents déjà envoyés à Paul restent dans l’historique.')).toBeTruthy()
  })

  it('Onglet Documents : bandeau des rappels, « Envoyer » dans la fenêtre Destinataires le fait disparaître', async () => {
    const parti = {
      id: 30, date: '2026-11-19', heure: '09:00', mode: 'AUTOMATIQUE', statut: 'ENVOYE', depart: { date: '2026-11-19', heure: '09:00' },
      elements: [{ type: 'DOCUMENT', reference: 'PROGRAMME', nom: 'Programme' }], echecs: 0, code_plan: '', nom_plan: '',
      attente: '', motif_blocage: '', destinataires: [{ categorie: 'APPRENANT', id: 1, nom: 'Lucie Bernard', email: 'l@x.fr' }],
      aussi: [{ nom: 'Lucie Bernard', date: '2026-12-01' }],
      a_envoyer: [{ id: 300, categorie: 'APPRENANT', personne: 3, nom: 'Marc Petit' }],
    }
    const fetchMock = await ouvrirOnglet('Documents', { envois: [parti] })
    const rappel = (await screen.findByText('À envoyer vous-même')).closest('p') // XE6 : bandeau discret
    expect(rappel.textContent).toBe('À envoyer vous-même· Marc Petit n’a pas reçu Programme')
    expect(screen.getByText('Aussi envoyé à Lucie Bernard le 01/12')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'C’est fait' })).toBeNull()
    fireEvent.click(within(rappel).getByRole('button', { name: 'Programme' }))
    const fenetre = await screen.findByRole('dialog', { name: 'Destinataires' })
    expect(await within(fenetre).findByText('À envoyer vous-même')).toBeTruthy()
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Envoyer à Marc Petit' }))
    await within(fenetre).findByText('Envoyé à Marc Petit.')
    await waitFor(() => expect(screen.queryByText(/n’a pas reçu/)).toBeNull())
    expect(fetchMock.mock.calls.some(([url, o]) => url.endsWith('/envois/30/destinataires/300/envoyer') && o.method === 'POST')).toBe(true)
  })
})

describe('Règles SCRUM-199', () => {
  it('fenêtre utile, sélection et corps', () => {
    expect(fenetreUtile({ partis: [], a_envoyer: [], a_venir: [] })).toBe(false)
    const lignes = lignesArrivee(ARRIVEE_PLAN)
    expect(lignes.partis.map((l) => l.coche)).toEqual([true, false])
    expect(resumeSelection(lignes)).toBe('3 sur 3 sélectionnés · 1 à envoyer maintenant · 2 à venir')
    expect(corpsArrivee(lignesArrivee(ARRIVEE_MAIN))).toEqual({ envoyer: [], a_venir: [] })
  })

  it('textes', () => {
    expect(infoConventionContrat({ ...ARRIVEE_PLAN, convention_contrat: false })).toBeNull()
    const particulier = infoConventionContrat({ ...ARRIVEE_PLAN, apprenant: { prenom: 'Léa', entreprise: '' } })
    expect(particulier.map((m) => m.texte || m.fort).join('')).toBe('Léa s’inscrit à titre personnel : le contrat lui est envoyé, pas la convention.')
    const marc = { prenom: 'Marc', nom: 'Petit' }
    expect(messageArrivee(marc, { recus: 0, ajoutes: 1 })).toBe('Marc Petit fait partie des destinataires de 1 envoi à venir.')
    expect(messageArrivee(marc, { recus: 0, ajoutes: 0 })).toBeNull()
    expect(aussiEnvoye({})).toEqual([])
    const groupes = rappelsParApprenant([{ id: 1, date: '2026-11-19', a_envoyer: [
      { id: 9, categorie: 'APPRENANT', personne: 3, nom: 'Marc Petit' }, { id: 10, categorie: 'ENTREPRISE', personne: 3, nom: 'DURAND' }] }])
    expect(groupes[0].lignes).toEqual([{ envoi: expect.objectContaining({ id: 1 }), destinataire: 9, depart: '2026-11-19' }])
    expect(groupes.map(titreRappels)).toEqual(['Marc Petit n’a pas reçu 1 document envoyé à ses camarades',
      'DURAND n’a pas reçu 1 document envoyé aux autres destinataires'])
    expect(texteRappel({ apprenant: { prenom: 'Marc', nom: 'Petit', entreprise: 'DURAND' },
      a_envoyer: [{ pour: 'Marc Petit · DURAND' }, { pour: 'DURAND' }] }))
      .toBe('2 documents déjà envoyés aux autres n’ont pas été envoyés à Marc ou à son entreprise DURAND. Envoyez-les avec « Envoyer » dans la fenêtre Destinataires de chaque envoi.')
    expect(textesRetrait(null)).toEqual([])
    expect(textesRetrait({ envois: 0, supprimes: 2, bloques: 1, entreprise: { nom: 'DURAND', envois: 3 } }, 'Marc').map((t) => t.texte)).toEqual([
      '2 envois qui n’étaient que pour Marc seront supprimés.',
      'Son entreprise DURAND n’a plus d’apprenant dans la session : les 3 envois à venir ne lui seront pas envoyés non plus.',
      '1 envoi du plan type n’aura plus de destinataire : blocage jusqu’à la prochaine inscription.',
      'Les documents déjà reçus par Marc restent dans l’historique.',
    ])
    // Un seul envoi : « l'envoi à venir » (pas « des 1 envoi »)
    const un = textesRetrait({ envois: 1, supprimes: 0, bloques: 0, entreprise: { nom: 'DURAND', envois: 1 } }, 'Marc')
    expect(un[0].fort).toBe('l’envoi à venir')
    expect(un[1].texte).toBe('Son entreprise DURAND n’a plus d’apprenant dans la session : l’envoi à venir ne lui sera pas envoyé non plus.')
    expect(messageRetrait(marc, { envois: 1, entreprise: { nom: 'DURAND' } }))
      .toBe('Retrait de la session effectué pour Marc Petit. L’envoi à venir ne lui sera pas envoyé. Son entreprise DURAND ne le recevra pas non plus.')
    expect(messageRetrait(marc, { envois: 0, entreprise: { nom: 'DURAND', envois: 2 } }))
      .toBe('Retrait de la session effectué pour Marc Petit. Son entreprise DURAND ne recevra pas les 2 envois à venir.')
    expect(noteHistorique(marc, { recus: 0 })).toBeNull()
  })
})
