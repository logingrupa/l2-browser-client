from native_catalog.table_layouts.armorgrp_table_layout import ARMORGRP_TABLE_LAYOUT
from native_catalog.table_layouts.chargrp_table_layout import CHARGRP_TABLE_LAYOUT
from native_catalog.table_layouts.npcgrp_table_layout import NPCGRP_TABLE_LAYOUT
from native_catalog.table_layouts.skillsoundgrp_table_layout import SKILLSOUNDGRP_TABLE_LAYOUT
from native_catalog.table_layouts.weapongrp_table_layout import WEAPONGRP_TABLE_LAYOUT

ACTOR_SOUND_TABLE_LAYOUTS = {pin.name: pin for pin in (ARMORGRP_TABLE_LAYOUT, CHARGRP_TABLE_LAYOUT, NPCGRP_TABLE_LAYOUT, SKILLSOUNDGRP_TABLE_LAYOUT,
                                                       WEAPONGRP_TABLE_LAYOUT)}
