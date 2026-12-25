import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '../../components/Toast'
import { OngletFacturation } from './OngletFacturation'

// SCRUM-293 « Brouillons et avoirs » : menus ⋯ par état, supprimer un brouillon, modifier un brouillon, annuler par un
// avoir ; API simulée (la liste suit les suppressions et les avoirs)
const facture = (id, etat, extra = {}) => ({
  id, numero: etat === 'CREEE' ? null : `FAC-2026-000${id}`, type_client: 'ENTREPRISE', client_nom: `Client ${id}`, salaries: ['Léa Martin'],
  montant_ht: '1050.00', montant_ttc: '1050.00', reste_ttc: '1050.00', etat, date_envoi: '2026-12-01', date_echeance: '2099-01-01',
  date_dernier_paiement: null, date_relance: null, ...extra,
})
const ok = (json, status = 200) => ({ ok: status < 400, status, json: async () => json })
const salarie = (id, nom, extra = {}) => ({ id, nom, heures_prevues: '21.00', heures_realisees: '21.00', numero_dossier_opco: '',
  adresse: '', code_postal: '', ville: '', numero_contrat: '', ...extra })
const PREP_BROUILLON = {
  session: { date_debut: '2026-12-08', date_fin: '2026-12-10', duree_prevue_heures: '21.00', prix_par_apprenant: '1050.00' },
  delai_paiement: '30', exonere_tva: true, opcos: ['OPCO Santé'],
  clients: [{ type: 'ENTREPRISE', id: 3, nom: 'Client 1', adresse: '3 rue Neuve', siren: '123456789', financeur: '', numero_convention: '',
    salaries: [salarie(11, 'Léa Martin'), salarie(12, 'Paul Durand')] }],
  brouillon: { id: 1, client: { type: 'ENTREPRISE', id: 3 }, date_debut: '2026-12-08', date_fin: '2026-12-10', duree_prevue_heures: '21.00',
    prix_unitaire_ht: '1050.00', numero_convention: 'CONV-9', financeur: '', delai_paiement: '45', adresse: null,
    lignes: [{ apprenant: 11, heures_realisees: '19.50', numero_dossier_opco: '', montant_ht: '900.00' }] },
}

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

function simuler({ factures, sessionAnnulee = false, avoir = () => ok({ id: 5, numero: 'AV-2026-0001', facture: 'FAC-2026-0002' }, 201),
  modification = () => ok({ id: 1 }), suppression = () => ok(null, 204) } = {}) {
  let liste = factures
  const fetchMock = vi.fn(async (url, options = {}) => {
    const id = Number(url.match(/\/factures\/(\d+)\//)?.[1])
    if (url.endsWith('/avoir/')) {
      const reponse = avoir(JSON.parse(options.body))
      if (reponse.ok) liste = liste.filter((f) => f.id !== id)
      return reponse
    }
    if (/\/factures\/\d+\/$/.test(url) && options.method === 'DELETE') {
      const reponse = suppression()
      if (reponse.ok) liste = liste.filter((f) => f.id !== id)
      return reponse
    }
    if (/\/factures\/\d+\/$/.test(url) && options.method === 'PUT') return modification(JSON.parse(options.body))
    if (url.includes('/factures/preparation/')) return ok(PREP_BROUILLON)
    if (/\/factures\/\d+\/$/.test(url)) {
      return ok({ ...liste.find((f) => f.id === id), statut: 'ENVOYEE', total_tva: '0.00', lignes: [], paiements: [], apercu_html: '<p>F</p>' })
    }
    return ok({ affichage_montants: 'TTC', exonere_tva: true, session_annulee: sessionAnnulee, emargement_cloture: true,
      a_facturer: { montant_ht: '0.00', montant_ttc: '0.00', nombre_apprenants: 0 },
      en_attente: { montant_ttc: '0.00', montant_retard_ttc: '0.00' }, encaisse: { montant_ttc: '0.00', pourcentage: null }, factures: liste })
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

async function ouvrirOnglet(options) {
  const fetchMock = simuler(options)
  render(<ToastProvider><OngletFacturation session={{ id: 5 }} /></ToastProvider>)
  await screen.findAllByRole('row')
  return fetchMock
}
const menu = (client) => {
  fireEvent.click(screen.getByRole('button', { name: `Autres actions pour la facture de ${client}` }))
  return screen.queryAllByRole('menuitem').map((m) => [m.textContent.trim(), m.className === 'fa-danger'])
}
const fermerMenu = () => fireEvent.mouseDown(document.body)

describe('menus ⋯ par état (SCRUM-293)', () => {
  it('Créée, Envoyée, En retard, Payée en partie ; pas de menu pour une facture payée', async () => {
    await ouvrirOnglet({ factures: [facture(1, 'CREEE'), facture(2, 'ENVOYEE'), facture(3, 'EN_RETARD'), facture(4, 'PAYEE_PARTIE', { reste_ttc: '50.00' }),
      facture(5, 'PAYEE', { reste_ttc: '0.00' })] })
    expect(menu('Client 1')).toEqual([['✉ Envoyer par e-mail', false], ['Modifier', false], ['Supprimer le brouillon', true]])
    fermerMenu()
    expect(menu('Client 2')).toEqual([['Voir la facture', false], ['Annuler par un avoir', true]])
    fermerMenu()
    expect(menu('Client 3')).toEqual([['Voir la facture', false], ['Enregistrer un paiement', false], ['Annuler par un avoir', true]])
    fermerMenu()
    expect(menu('Client 4')).toEqual([['Voir la facture', false], ['Enregistrer un paiement', false]])  // un paiement reçu : pas d'avoir
    fermerMenu()
    expect(screen.queryByRole('button', { name: 'Autres actions pour la facture de Client 5' })).toBeNull()
  })
})

describe('brouillons (SCRUM-293)', () => {
  it('« Supprimer le brouillon » : appel DELETE direct, toast, ligne disparue', async () => {
    const fetchMock = await ouvrirOnglet({ factures: [facture(1, 'CREEE'), facture(2, 'ENVOYEE')] })
    menu('Client 1')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Supprimer le brouillon' }))
    expect(await screen.findByText('Brouillon supprimé')).toBeTruthy()
    expect(fetchMock.mock.calls.find(([, o]) => o?.method === 'DELETE')[0]).toMatch(/\/factures\/1\/$/)
    await waitFor(() => expect(screen.queryByText('Client 1', { selector: '.fa-client b' })).toBeNull())  // liste relue
  })

  it('suppression refusée : toast d’erreur', async () => {
    await ouvrirOnglet({ factures: [facture(1, 'CREEE')],
      suppression: () => ok({ code: 'FACTURE_ENVOYEE', detail: 'Une facture envoyée ne peut pas être supprimée : annulez-la par un avoir.' }, 409) })
    menu('Client 1')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Supprimer le brouillon' }))
    expect(await screen.findByText('Une facture envoyée ne peut pas être supprimée : annulez-la par un avoir.')).toBeTruthy()
  })

  it('« Modifier » : fenêtre pré-remplie, client désactivé, « Enregistrer les modifications », toast', async () => {
    const fetchMock = await ouvrirOnglet({ factures: [facture(1, 'CREEE')] })
    menu('Client 1')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Modifier' }))
    const fenetre = await screen.findByRole('dialog', { name: 'Modifier la facture' })
    await within(fenetre).findByLabelText('Client')
    expect(fetchMock.mock.calls.some(([u]) => u.endsWith('/factures/preparation/?facture=1'))).toBe(true)
    expect(within(fenetre).getByLabelText('Client').disabled).toBe(true)
    expect(within(fenetre).getByLabelText('N° de convention').value).toBe('CONV-9')
    expect(within(fenetre).getByLabelText('Échéance').value).toBe('45')
    expect(within(fenetre).getByLabelText('Facturer Léa Martin').checked).toBe(true)
    expect(within(fenetre).getByLabelText('Heures réalisées par Léa Martin').value).toBe('19.5')
    expect(within(fenetre).getByLabelText('Montant de Léa Martin').value).toBe('900.00')
    expect(within(fenetre).getByLabelText('Facturer Paul Durand').checked).toBe(false)
    expect(within(fenetre).queryByRole('button', { name: 'Facturer un salarié à titre personnel' })).toBeNull()
    fireEvent.change(within(fenetre).getByLabelText('Prix de la formation HT par apprenant'), { target: { value: '1000' } })
    expect(within(fenetre).getByLabelText('Montant de Léa Martin').value).toBe('900.00')  // modifié à la main : ne suit pas
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Enregistrer les modifications' }))
    expect(await screen.findByText('Facture modifiée')).toBeTruthy()
    const put = fetchMock.mock.calls.find(([, o]) => o?.method === 'PUT')
    expect(put[0]).toMatch(/\/factures\/1\/$/)
    expect(JSON.parse(put[1].body)).toMatchObject({ numero_convention: 'CONV-9', delai_paiement: '45',
      lignes: [{ apprenant: 11, heures_realisees: '19.5', montant_ht: '900.00' }] })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('modification refusée par le serveur : toast, fenêtre ouverte', async () => {
    await ouvrirOnglet({ factures: [facture(1, 'CREEE')],
      modification: () => ok({ code: 'FACTURE_ENVOYEE', detail: 'Une facture envoyée ne peut pas être modifiée.' }, 409) })
    menu('Client 1')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Modifier' }))
    const fenetre = await screen.findByRole('dialog', { name: 'Modifier la facture' })
    await within(fenetre).findByLabelText('Client')
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Enregistrer les modifications' }))
    expect(await screen.findByText('Une facture envoyée ne peut pas être modifiée.')).toBeTruthy()
    expect(screen.getByRole('dialog', { name: 'Modifier la facture' })).toBeTruthy()
  })

  it('fenêtre d’une facture Créée : « Modifier » et « Supprimer » (rouge) à gauche, « Envoyer » à droite', async () => {
    await ouvrirOnglet({ factures: [facture(1, 'CREEE')] })
    fireEvent.click(screen.getByRole('button', { name: 'Créée : ouvrir la facture de Client 1' }))
    const fenetre = await screen.findByRole('dialog')
    await within(fenetre).findByTitle(/^Aperçu/)
    expect(within(fenetre).getAllByRole('button').slice(1).map((b) => b.textContent.trim()))
      .toEqual(['Télécharger', 'Modifier', 'Supprimer', '✉ Envoyer par e-mail'])
    expect(within(fenetre).getByRole('button', { name: 'Supprimer' }).className).toContain('fa-danger')
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Supprimer' }))
    expect(await screen.findByText('Brouillon supprimé')).toBeTruthy()
  })
})

describe('annuler par un avoir (SCRUM-293)', () => {
  const ouvrirAvoir = async (client = 'Client 2') => {
    menu(client)
    fireEvent.click(screen.getByRole('menuitem', { name: 'Annuler par un avoir' }))
    return screen.findByRole('dialog', { name: 'Annuler la facture FAC-2026-0002' })
  }

  it('texte avec montant et client, motif « Erreur » ; avoir créé : toast et facture retirée', async () => {
    const fetchMock = await ouvrirOnglet({ factures: [facture(2, 'ENVOYEE')] })
    const fenetre = await ouvrirAvoir()
    expect(within(fenetre).getByText(/Une facture envoyée ne peut pas être supprimée\./).textContent).toBe(
      'Une facture envoyée ne peut pas être supprimée. Pour l’annuler, le logiciel crée un avoir du même montant (1 050,00 €) '
      + 'et l’envoie à Client 2. Vous pourrez ensuite créer une nouvelle facture.')
    expect(within(fenetre).getByText('avoir').tagName).toBe('B')
    expect([...within(fenetre).getByLabelText('Motif').options].map((o) => o.textContent))
      .toEqual(['Erreur sur la facture', 'Changement de payeur', 'Formation annulée'])
    expect(within(fenetre).getByLabelText('Motif').value).toBe('ERREUR')
    fireEvent.change(within(fenetre).getByLabelText('Motif'), { target: { value: 'CHANGEMENT_PAYEUR' } })
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Créer l’avoir' }))
    expect(await screen.findByText('Avoir AV-2026-0001 créé : la facture FAC-2026-0002 est annulée')).toBeTruthy()
    expect(JSON.parse(fetchMock.mock.calls.find(([u]) => u.endsWith('/avoir/'))[1].body)).toEqual({ motif: 'CHANGEMENT_PAYEUR', annuler_liee: false })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(await screen.findByText('Aucune facture pour le moment · cliquez sur « Créer une facture »')).toBeTruthy()
  })

  it('session annulée : « Formation annulée » par défaut ; « Retour » ferme', async () => {
    await ouvrirOnglet({ factures: [facture(2, 'ENVOYEE')], sessionAnnulee: true })
    const fenetre = await ouvrirAvoir()
    expect(within(fenetre).getByLabelText('Motif').value).toBe('FORMATION_ANNULEE')
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Retour' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('erreur 409 ou 502 : message dans la fenêtre, qui reste ouverte', async () => {
    await ouvrirOnglet({ factures: [facture(2, 'EN_RETARD', { date_echeance: '2026-12-01' })],
      avoir: () => ok({ code: 'ENVOI_IMPOSSIBLE', detail: 'L’e-mail n’a pas pu partir. Réessayez dans quelques minutes.' }, 502) })
    const fenetre = await ouvrirAvoir()
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Créer l’avoir' }))
    expect((await within(fenetre).findByRole('alert')).textContent).toBe('L’e-mail n’a pas pu partir. Réessayez dans quelques minutes.')
    expect(within(fenetre).getByRole('button', { name: 'Créer l’avoir' }).disabled).toBe(false)
  })

  it('fenêtre d’une facture envoyée : « Annuler par un avoir » (rouge) à côté de « Relancer »', async () => {
    await ouvrirOnglet({ factures: [facture(2, 'EN_RETARD', { date_echeance: '2026-12-01' })] })
    menu('Client 2')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Voir la facture' }))
    const fenetre = await screen.findByRole('dialog')
    await within(fenetre).findByTitle(/^Aperçu/)
    expect(within(fenetre).getAllByRole('button').slice(1).map((b) => b.textContent.trim()))
      .toEqual(['Télécharger', '🔔 Relancer', 'Annuler par un avoir', 'Enregistrer un paiement'])
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Annuler par un avoir' }))
    expect(await screen.findByRole('dialog', { name: 'Annuler la facture FAC-2026-0002' })).toBeTruthy()
  })
})

describe('règles des brouillons (SCRUM-293)', () => {
  it('brouillon d’un salarié facturé à titre personnel : retrouvé dans son entreprise, adresse reprise', async () => {
    const { clientDuBrouillon, formulaireBrouillon } = await import('./serviceFacturationSession')
    const brouillon = { ...PREP_BROUILLON.brouillon, client: { type: 'PARTICULIER', id: 12 },
      adresse: { adresse: '1 rue A', code_postal: '69001', ville: 'Lyon' }, lignes: [{ apprenant: 12, heures_realisees: '21.00', montant_ht: '1050.00' }] }
    const { client, perso } = clientDuBrouillon(PREP_BROUILLON, brouillon)
    expect([client.type, client.nom, perso.nom]).toEqual(['PARTICULIER', 'Paul Durand', 'Paul Durand'])
    const form = formulaireBrouillon(PREP_BROUILLON, client, brouillon)
    expect(form.adresse).toEqual({ adresse: '1 rue A', code_postal: '69001', ville: 'Lyon' })
    expect(form.lignes.map((l) => [l.id, l.coche, l.modifie, l.dossier])).toEqual([[12, true, false, '']])
    expect(clientDuBrouillon(PREP_BROUILLON, { ...brouillon, client: { type: 'PARTICULIER', id: 99 } }).client.nom).toBe('Client 1')
  })
})
