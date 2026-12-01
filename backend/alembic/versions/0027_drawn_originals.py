"""drawn originals: the segmenter's box of a redrawn segment

Revision ID: 0027
Revises: 0026

Curator follow-up 2026-11-30: a redraw keeps the segment but changes its box and crop; the
segmentation cache must still hold what the segmenter found. drawn_segments gets the first box,
crop and drawing flag of a redrawn segmenter box (NULL for a box the curator drew new).

Downgrade: drops the three columns (a redrawn box then stays out of the cache).
"""

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql as pg

from alembic import op

revision = "0027"
down_revision = "0026"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("drawn_segments", sa.Column("orig_bbox", pg.ARRAY(sa.Integer), nullable=True))
    op.add_column("drawn_segments", sa.Column("orig_sha256", sa.CHAR(64), nullable=True))
    op.add_column("drawn_segments", sa.Column("orig_check_drawing", sa.Boolean, nullable=True))


def downgrade() -> None:
    for name in ("orig_check_drawing", "orig_sha256", "orig_bbox"):
        op.drop_column("drawn_segments", name)
