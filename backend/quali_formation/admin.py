from django.contrib import admin

from quali_formation.models import Formation, Organisme, Sequence, Session


class SequenceInline(admin.TabularInline):
    model = Sequence
    extra = 0


class SessionInline(admin.TabularInline):
    model = Session
    extra = 0


@admin.register(Formation)
class FormationAdmin(admin.ModelAdmin):
    list_display = ('reference', 'intitule', 'statut', 'publication', 'version', 'date_mise_a_jour')
    list_filter = ('statut', 'publication', 'modalite')
    search_fields = ('reference', 'intitule')
    inlines = (SequenceInline, SessionInline)


# SCRUM-307 (RG9) : le support active ou désactive l'IA d'un organisme (pas d'écran dans l'application)
@admin.register(Organisme)
class OrganismeAdmin(admin.ModelAdmin):
    list_display = ('raison_sociale', 'siret', 'ia_active')
    list_filter = ('ia_active',)
    list_editable = ('ia_active',)
    search_fields = ('raison_sociale', 'siret')
