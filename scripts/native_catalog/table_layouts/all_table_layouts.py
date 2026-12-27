from native_catalog.table_layouts.actionname_table_layout import ACTIONNAME_TABLE_LAYOUT
from native_catalog.table_layouts.armorgrp_table_layout import ARMORGRP_TABLE_LAYOUT
from native_catalog.table_layouts.castlename_table_layout import CASTLENAME_TABLE_LAYOUT
from native_catalog.table_layouts.chargrp_table_layout import CHARGRP_TABLE_LAYOUT
from native_catalog.table_layouts.classinfo_table_layout import CLASSINFO_TABLE_LAYOUT
from native_catalog.table_layouts.clientdata_table_layout import CLIENTDATA_TABLE_LAYOUT
from native_catalog.table_layouts.commandname_table_layout import COMMANDNAME_TABLE_LAYOUT
from native_catalog.table_layouts.credit_table_layout import CREDIT_TABLE_LAYOUT
from native_catalog.table_layouts.entereventgrp_table_layout import ENTEREVENTGRP_TABLE_LAYOUT
from native_catalog.table_layouts.etcitemgrp_table_layout import ETCITEMGRP_TABLE_LAYOUT
from native_catalog.table_layouts.eula_table_layout import EULA_TABLE_LAYOUT
from native_catalog.table_layouts.gametip_table_layout import GAMETIP_TABLE_LAYOUT
from native_catalog.table_layouts.hairaccessorylocgrp_table_layout import HAIRACCESSORYLOCGRP_TABLE_LAYOUT
from native_catalog.table_layouts.hennagrp_table_layout import HENNAGRP_TABLE_LAYOUT
from native_catalog.table_layouts.huntingzone_table_layout import HUNTINGZONE_TABLE_LAYOUT
from native_catalog.table_layouts.itemname_table_layout import ITEMNAME_TABLE_LAYOUT
from native_catalog.table_layouts.logongrp_table_layout import LOGONGRP_TABLE_LAYOUT
from native_catalog.table_layouts.mobskillanimgrp_table_layout import MOBSKILLANIMGRP_TABLE_LAYOUT
from native_catalog.table_layouts.musicinfo_table_layout import MUSICINFO_TABLE_LAYOUT
from native_catalog.table_layouts.npcgrp_table_layout import NPCGRP_TABLE_LAYOUT
from native_catalog.table_layouts.npcname_table_layout import NPCNAME_TABLE_LAYOUT
from native_catalog.table_layouts.obscene_table_layout import OBSCENE_TABLE_LAYOUT
from native_catalog.table_layouts.optiondata_client_table_layout import OPTIONDATA_CLIENT_TABLE_LAYOUT
from native_catalog.table_layouts.questname_table_layout import QUESTNAME_TABLE_LAYOUT
from native_catalog.table_layouts.raiddata_table_layout import RAIDDATA_TABLE_LAYOUT
from native_catalog.table_layouts.recipe_c_table_layout import RECIPE_C_TABLE_LAYOUT
from native_catalog.table_layouts.servername_table_layout import SERVERNAME_TABLE_LAYOUT
from native_catalog.table_layouts.skillgrp_table_layout import SKILLGRP_TABLE_LAYOUT
from native_catalog.table_layouts.skillname_table_layout import SKILLNAME_TABLE_LAYOUT
from native_catalog.table_layouts.skillsoundgrp_table_layout import SKILLSOUNDGRP_TABLE_LAYOUT
from native_catalog.table_layouts.staticobject_table_layout import STATICOBJECT_TABLE_LAYOUT
from native_catalog.table_layouts.symbolname_table_layout import SYMBOLNAME_TABLE_LAYOUT
from native_catalog.table_layouts.sysstring_table_layout import SYSSTRING_TABLE_LAYOUT
from native_catalog.table_layouts.systemmsg_table_layout import SYSTEMMSG_TABLE_LAYOUT
from native_catalog.table_layouts.variationeffectgrp_table_layout import VARIATIONEFFECTGRP_TABLE_LAYOUT
from native_catalog.table_layouts.weapongrp_table_layout import WEAPONGRP_TABLE_LAYOUT
from native_catalog.table_layouts.zonename_table_layout import ZONENAME_TABLE_LAYOUT

ALL_TABLE_LAYOUTS = {pin.name: pin for pin in (
    ACTIONNAME_TABLE_LAYOUT,
    ARMORGRP_TABLE_LAYOUT,
    CASTLENAME_TABLE_LAYOUT,
    CHARGRP_TABLE_LAYOUT,
    CLASSINFO_TABLE_LAYOUT,
    CLIENTDATA_TABLE_LAYOUT,
    COMMANDNAME_TABLE_LAYOUT,
    CREDIT_TABLE_LAYOUT,
    ENTEREVENTGRP_TABLE_LAYOUT,
    ETCITEMGRP_TABLE_LAYOUT,
    EULA_TABLE_LAYOUT,
    GAMETIP_TABLE_LAYOUT,
    HAIRACCESSORYLOCGRP_TABLE_LAYOUT,
    HENNAGRP_TABLE_LAYOUT,
    HUNTINGZONE_TABLE_LAYOUT,
    ITEMNAME_TABLE_LAYOUT,
    LOGONGRP_TABLE_LAYOUT,
    MOBSKILLANIMGRP_TABLE_LAYOUT,
    MUSICINFO_TABLE_LAYOUT,
    NPCGRP_TABLE_LAYOUT,
    NPCNAME_TABLE_LAYOUT,
    OBSCENE_TABLE_LAYOUT,
    OPTIONDATA_CLIENT_TABLE_LAYOUT,
    QUESTNAME_TABLE_LAYOUT,
    RAIDDATA_TABLE_LAYOUT,
    RECIPE_C_TABLE_LAYOUT,
    SERVERNAME_TABLE_LAYOUT,
    SKILLGRP_TABLE_LAYOUT,
    SKILLNAME_TABLE_LAYOUT,
    SKILLSOUNDGRP_TABLE_LAYOUT,
    STATICOBJECT_TABLE_LAYOUT,
    SYMBOLNAME_TABLE_LAYOUT,
    SYSSTRING_TABLE_LAYOUT,
    SYSTEMMSG_TABLE_LAYOUT,
    VARIATIONEFFECTGRP_TABLE_LAYOUT,
    WEAPONGRP_TABLE_LAYOUT,
    ZONENAME_TABLE_LAYOUT,
)}
