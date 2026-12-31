import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { routes } from '../App'
import { today } from '../formations/catalogue'
import * as service from '../formations/service'

beforeEach(() => service.chargerExemples())
afterEach(cleanup)

async function ouvrir(adresse) {
  const router = createMemoryRouter(routes, { initialEntries: [adresse] })
  render(<RouterProvider router={router} />)
  await screen.findByRole('heading', { name: 'Informations de base' })
  return router
}
const saisir = (label, valeur) => fireEvent.change(screen.getByLabelText(label, { exact: false }), { target: { value: valeur } })
const derniere = async () => (await service.listerFormations()).find((f) => f.title === 'Excel débutant')

describe('Informations de base : organisme et auteur', () => {
  afterEach(() => vi.unstubAllGlobals())
  const identification = () => screen.getByLabelText('Identification de la fiche').textContent

  it('nouvelle formation : centre et prénom-nom du compte connecté, jamais les valeurs du prototype', async () => {
    const compte = { id: 7, email: 'marie@centre.fr', prenom: 'Marie', nom: 'Arnaud', role: 'GESTIONNAIRE',
      organisme: { id: 3, raison_sociale: 'Centre Test 112 A' } }
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => compte })))
    await ouvrir('/formations/nouvelle')
    await waitFor(() => expect(identification()).toContain('Organisme Centre Test 112 A'))
    expect(identification()).toContain('Préparée par Marie Arnaud')
    expect(identification()).not.toMatch(/Cap Compétences|Camille Laurent/)
  })

  it('compte inconnu (hors connexion) : « — » plutôt qu’un nom inventé', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 401, json: async () => ({}) })))
    await ouvrir('/formations/nouvelle')
    expect(identification()).toContain('Organisme —')
    expect(identification()).toContain('Préparée par —')
  })
})

describe('Formulaire de création / modification', () => {
  it('enregistre un brouillon avec le seul intitulé, référence FOR-AAAA-NNN et version 1 (RG02, RG03, RG04)', async () => {
    const router = await ouvrir('/formations/nouvelle')
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer en brouillon' }))
    expect(screen.getByText('Ce champ est obligatoire.')).toBeTruthy()
    saisir('Intitulé de la formation', 'Excel débutant')
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer en brouillon' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/formations'))
    const f = await derniere()
    expect(f.statut).toBe('brouillon')
    expect(f.version).toBe(1)
    expect(f.ref).toBe(`FOR-${today().slice(0, 4)}-${today().startsWith('2026') ? '020' : '001'}`)
  })

  it('création à la main : retour à la liste des formations avec un message de confirmation (comme avant SCRUM-309)', async () => {
    let router = await ouvrir('/formations/nouvelle')
    saisir('Intitulé de la formation', 'Excel débutant')
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer en brouillon' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/formations'))
    expect(await screen.findByText('« Excel débutant » est enregistrée en brouillon.')).toBeTruthy()
    cleanup()
    router = await ouvrir('/formations/nouvelle')
    saisir('Intitulé de la formation', 'Word débutant')
    saisir('Durée (en heures)', '7')
    fireEvent.click(screen.getByRole('button', { name: 'Valider' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Valider quand même' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/formations'))
    expect(await screen.findByText(/^« Word débutant » est enregistrée comme incomplète/)).toBeTruthy()
  })

  it('refuse de valider sans durée supérieure à 0 (RG01)', async () => {
    await ouvrir('/formations/nouvelle')
    saisir('Intitulé de la formation', 'Excel débutant')
    fireEvent.click(screen.getByRole('button', { name: 'Valider' }))
    expect(screen.getByText('Indiquez une durée supérieure à 0.')).toBeTruthy()
    expect(screen.getByRole('alert').textContent).toContain('Impossible de valider.')
  })

  it('liste les blocs manquants et enregistre « Incomplète » avec « Valider quand même » (RG14, RG15)', async () => {
    const router = await ouvrir('/formations/nouvelle')
    saisir('Intitulé de la formation', 'Excel débutant')
    saisir('Durée (en heures)', '7')
    fireEvent.click(screen.getByRole('button', { name: 'Valider' }))
    expect(await screen.findByRole('heading', { name: 'Il manque des informations pour Qualiopi' })).toBeTruthy()
    expect(screen.getByText('Vous pouvez compléter la formation maintenant, ou la valider quand même.')).toBeTruthy()
    // 11 blocs (SCRUM-296 : avec « Type de reconnaissance non renseigné » sous le bloc « Reconnaissance et document
    // remis »), puis SCRUM-110 : « Aucun objectif pédagogique saisi » et « Aucune séquence dans le programme »
    expect(within(screen.getByRole('dialog')).getAllByRole('listitem')).toHaveLength(14)
    fireEvent.click(screen.getByRole('button', { name: 'Valider quand même' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/formations'))
    expect((await derniere()).statut).toBe('incomplete')
  })

  it('la liste signale « Aucun objectif pédagogique saisi » et « Aucune séquence dans le programme » (SCRUM-110)', async () => {
    await ouvrir('/formations/nouvelle')
    saisir('Intitulé de la formation', 'Excel débutant')
    saisir('Durée (en heures)', '7')
    fireEvent.click(screen.getByRole('button', { name: 'Valider' }))
    const lignes = within(await screen.findByRole('dialog')).getAllByRole('listitem').map((li) => li.querySelector('.mi-t').textContent)
    expect(lignes.slice(-2)).toEqual(['Aucun objectif pédagogique saisi', 'Aucune séquence dans le programme'])
    expect(lignes).not.toContain('Programme')
    expect(lignes).not.toContain('Objectifs')
    // « Compléter » ouvre le bloc concerné
    fireEvent.click(screen.getByRole('button', { name: /Aucun objectif pédagogique saisi/ }))
    expect(await screen.findByRole('heading', { level: 3, name: 'Objectifs pédagogiques' })).toBeTruthy()
  })

  it('signale les objectifs et séquences non reliés, puis enregistre « Incomplète » (SCRUM-110, RG-110-8)', async () => {
    // « Excel avancé » (n° 2) est complète : on ajoute un objectif relié à aucune séquence
    const f = await service.obtenirFormation(2)
    await service.enregistrerFormation({ ...f, values: { ...f.values, objectifs: ['Créer un tableau croisé', 'Automatiser un rapport'], modules: [{ ...f.values.modules[0], objectifs: ['Créer un tableau croisé'] }, ...f.values.modules.slice(1).map((m) => ({ ...m, objectifs: [] }))] } }, 'validee')
    const router = await ouvrir('/formations/2/modifier')
    fireEvent.click(screen.getByRole('button', { name: 'Valider' }))
    const dialogue = await screen.findByRole('dialog')
    const lignes = within(dialogue).getAllByRole('listitem').map((li) => li.querySelector('.mi-t').textContent)
    expect(lignes[0]).toBe('L’objectif B n’est travaillé dans aucune séquence')
    // SCRUM-310 : puis la durée totale (14 h de séquences pour une formation de 7 h)
    expect(lignes.slice(1, -1).every((l) => /^La séquence \d+ n’est reliée à aucun objectif$/.test(l))).toBe(true)
    expect(lignes.at(-1)).toBe('La durée des séquences (14 h) ne correspond pas à la durée de la formation (7 h)')
    fireEvent.click(screen.getByRole('button', { name: 'Valider quand même' }))
    await waitFor(() => expect(router.state.location.pathname).not.toBe('/formations/2/modifier'))
    expect((await service.obtenirFormation(2)).statut).toBe('incomplete')
  })

  describe('tout est rempli sauf le programme (SCRUM-20)', () => {
    // « Excel avancé » (n° 2) est complète : on retire son programme
    beforeEach(async () => {
      const f = await service.obtenirFormation(2)
      await service.enregistrerFormation({ ...f, values: { ...f.values, modules: [] } }, 'incomplete')
    })
    const validerSansProgramme = async () => {
      const router = await ouvrir('/formations/2/modifier')
      fireEvent.click(screen.getByRole('button', { name: 'Valider' }))
      expect(await screen.findByRole('heading', { name: 'Le programme n’est pas encore créé' })).toBeTruthy()
      expect(screen.queryByRole('heading', { name: 'Il manque des informations pour Qualiopi' })).toBeNull()
      return router
    }

    it('propose « Annuler », « Valider quand même » et « Créer le programme »', async () => {
      await validerSansProgramme()
      expect(within(screen.getByRole('dialog')).getAllByRole('button').map((b) => b.textContent)).toEqual(['Annuler', 'Valider quand même', 'Créer le programme'])
      fireEvent.click(screen.getByRole('button', { name: 'Annuler' }))
      expect(screen.queryByRole('dialog')).toBeNull()
    })

    it('« Créer le programme » ouvre l’étape Programme', async () => {
      await validerSansProgramme()
      fireEvent.click(screen.getByRole('button', { name: 'Créer le programme' }))
      expect(await screen.findByRole('heading', { level: 3, name: 'Créer un programme' })).toBeTruthy()
    })

    it('« Valider quand même » enregistre la formation « Incomplète »', async () => {
      const router = await validerSansProgramme()
      fireEvent.click(screen.getByRole('button', { name: 'Valider quand même' }))
      await waitFor(() => expect(router.state.location.pathname).toBe('/formations'))
      expect((await service.obtenirFormation(2)).statut).toBe('incomplete')
    })
  })

  describe('même intitulé qu’une autre formation (SCRUM-20)', () => {
    const nombre = async () => (await service.listerFormations()).filter((f) => f.title === 'Excel avancé').length

    it('en brouillon : « Annuler » ne crée rien, « Enregistrer quand même » crée la formation', async () => {
      const router = await ouvrir('/formations/nouvelle')
      saisir('Intitulé de la formation', '  excel   AVANCÉ ')
      fireEvent.click(screen.getByRole('button', { name: 'Enregistrer en brouillon' }))
      expect(await screen.findByRole('heading', { name: 'Une formation portant le même nom existe déjà' })).toBeTruthy()
      expect(within(screen.getByRole('dialog')).getAllByRole('button').map((b) => b.textContent)).toEqual(['Annuler', 'Enregistrer quand même'])
      fireEvent.click(screen.getByRole('button', { name: 'Annuler' }))
      expect(router.state.location.pathname).toBe('/formations/nouvelle')
      saisir('Intitulé de la formation', 'Excel avancé')
      fireEvent.click(screen.getByRole('button', { name: 'Enregistrer en brouillon' }))
      fireEvent.click(await screen.findByRole('button', { name: 'Enregistrer quand même' }))
      await waitFor(() => expect(router.state.location.pathname).toBe('/formations'))
      expect(await nombre()).toBe(2)
    })

    it('en validation : « Valider quand même » enregistre la formation', async () => {
      const router = await ouvrir('/formations/nouvelle')
      saisir('Intitulé de la formation', 'Excel avancé')
      saisir('Durée (en heures)', '7')
      fireEvent.click(screen.getByRole('button', { name: 'Valider' }))
      fireEvent.click(await screen.findByRole('button', { name: 'Valider quand même' }))  // blocs manquants
      expect(await screen.findByRole('heading', { name: 'Une formation portant le même nom existe déjà' })).toBeTruthy()
      fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Valider quand même' }))
      await waitFor(() => expect(router.state.location.pathname).toBe('/formations'))
      expect(await nombre()).toBe(2)
    })

    it('modifier une formation sans changer son intitulé ne déclenche pas la pop-up', async () => {
      const router = await ouvrir('/formations/2/modifier')
      fireEvent.click(screen.getByRole('button', { name: 'Enregistrer en brouillon' }))
      await waitFor(() => expect(router.state.location.pathname).toBe('/formations'))
      expect(screen.queryByRole('heading', { name: 'Une formation portant le même nom existe déjà' })).toBeNull()
    })
  })

  it('valide une formation complète et augmente sa version (RG04, RG13)', async () => {
    // version 2 ; SCRUM-310 : durée de la formation égale à celle de ses séquences (14 h)
    await service.enregistrerFormation({ ...(await service.obtenirFormation(6)), duree: '14' }, 'brouillon')
    await ouvrir('/formations/6/modifier')
    fireEvent.click(screen.getByRole('button', { name: 'Valider' }))
    await waitFor(async () => expect((await service.obtenirFormation(6)).statut).toBe('validee'))
    expect((await service.obtenirFormation(6)).version).toBe(3)
  })

  it('demande confirmation en quittant avec des modifications non enregistrées (RG05)', async () => {
    const router = await ouvrir('/formations/2/modifier')
    fireEvent.click(screen.getByRole('button', { name: 'Quitter sans sauvegarder' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/formations'))
    await router.navigate('/formations/2/modifier')
    // Formulaire complet rechargé : plus d'1 s (délai par défaut) sur un poste chargé
    await screen.findByRole('heading', { name: 'Informations de base' }, { timeout: 5000 })
    saisir('Intitulé de la formation', 'Excel avancé — 2027')
    fireEvent.click(screen.getByRole('button', { name: 'Quitter sans sauvegarder' }))
    expect(await screen.findByRole('heading', { name: 'Quitter sans sauvegarder ?' })).toBeTruthy()
    // Même protection en cliquant sur un lien du menu
    fireEvent.click(screen.getByRole('button', { name: 'Annuler' }))
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Menu principal' })).getByText('Tableau de bord'))
    expect(await screen.findByRole('heading', { name: 'Quitter sans sauvegarder ?' })).toBeTruthy()
  })

  it('n’affiche l’assistance à distance que hors présentiel (RG10)', async () => {
    await ouvrir('/formations/nouvelle')
    fireEvent.click(screen.getByRole('button', { name: 'Formateurs : à remplir' }))
    expect(screen.queryByText(/Assistance à distance/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Fermer' }))
    fireEvent.click(screen.getByLabelText('Mixte'))
    fireEvent.click(screen.getByRole('button', { name: 'Formateurs : à remplir' }))
    expect(screen.getByText(/Assistance à distance/)).toBeTruthy()
  })

  it('accepte plusieurs choix et une réponse « Autre » libre (RG11)', async () => {
    await ouvrir('/formations/nouvelle')
    fireEvent.click(screen.getByRole('button', { name: 'Satisfaction : à remplir' }))
    const liste = screen.getByRole('button', { name: "Comment recueillez-vous l'avis ?" })
    expect(liste.textContent).toBe('Choisir dans la liste')
    fireEvent.click(liste)
    fireEvent.click(screen.getByRole('option', { name: 'À chaud (fin de formation)' }))
    fireEvent.click(screen.getByRole('option', { name: 'À froid (3 mois après)' }))
    fireEvent.click(screen.getByRole('button', { name: 'Autre (précisez)…' }))
    fireEvent.change(screen.getByLabelText('Autre : précisez votre réponse'), { target: { value: 'Entretien téléphonique' } })
    fireEvent.click(screen.getByRole('button', { name: 'Ajouter' }))
    expect(liste.textContent).toBe('3 choix sélectionnés')
    expect(screen.getByDisplayValue('Entretien téléphonique')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Fermer' }))
    expect(screen.getByRole('button', { name: 'Satisfaction : complété' })).toBeTruthy()
  })

  it('exige un titre pour une autre information (RG12)', async () => {
    await ouvrir('/formations/nouvelle')
    fireEvent.click(screen.getByRole('button', { name: 'Ajouter une autre information' }))
    expect(screen.getByLabelText('Titre de l\'information').required).toBe(true)
    saisir('Titre de l\'information', 'Matériel à apporter')
    fireEvent.click(screen.getByRole('button', { name: 'Ajouter' }))
    expect(screen.getByText('Matériel à apporter')).toBeTruthy()
  })

  it('pagine les 12 blocs du contenu sans passer par le programme', async () => {
    await ouvrir('/formations/nouvelle')
    fireEvent.click(screen.getByRole('button', { name: 'Public et prérequis : à remplir' }))
    expect(screen.getByText('Champ 1 sur 12')).toBeTruthy()
    expect(screen.queryByRole('button', { name: '← Précédent' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Suivant →' }))
    expect(screen.getByRole('heading', { level: 3, name: 'Objectifs pédagogiques' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Suivant →' }))
    expect(screen.getByRole('heading', { level: 3, name: 'Méthodes et moyens' })).toBeTruthy()
    expect(screen.getByText('Champ 3 sur 12')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '← Précédent' }))
    expect(screen.getByRole('heading', { level: 3, name: 'Objectifs pédagogiques' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Évaluation et suivi/ }))
    expect(screen.getByText('Champ 8 sur 12')).toBeTruthy()
    for (let i = 0; i < 4; i++) fireEvent.click(screen.getByRole('button', { name: 'Suivant →' }))
    expect(screen.getByRole('heading', { level: 3, name: 'Indicateurs de résultats' })).toBeTruthy()
    expect(screen.getByText('Champ 12 sur 12')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Suivant →' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Terminer' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})
