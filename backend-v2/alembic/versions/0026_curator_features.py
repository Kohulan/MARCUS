"""curator features: drawn boxes, the natural mark, edited R-group rows

Revision ID: 0026
Revises: 0025

Curator test 2026-11-30 (owner: "Build all"):
- drawn_segments: a box the curator drew or redrew (marcus.core.boxes); kept out of the
  segmentation cache. No row for every existing segment.
- natural_marks: the curator's mark, true natural product, false synthetic; no row: not set.
Tables of their own, not columns: the migration tests of older revisions insert segments and
curations through the ORM (as segment_numbers, 0025).
- curated_rgroup_rows: a scaffold's R-group rows as the curator edited them (one row per
  segment; same shape as rgroup_extractions.rows). Build uses them before the extracted rows.

Downgrade: drops all three (drawn boxes stay as plain segments; marks and edited rows go).
"""

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql as pg

from alembic import op

revision = "0026"
down_revision = "0025"
branch_labels = None
depends_on = None


def upgrade() -> None:
    for name in ("drawn_segments", "natural_marks"):
        cols = [
            sa.Column(
                "segment_id",
                pg.UUID(as_uuid=True),
                sa.ForeignKey("segments.id", ondelete="CASCADE"),
                primary_key=True,
            )
        ]
        if name == "natural_marks":
            cols.append(sa.Column("natural", sa.Boolean, nullable=False))
        op.create_table(name, *cols)
    op.create_table(
        "curated_rgroup_rows",
        sa.Column(
            "segment_id",
            pg.UUID(as_uuid=True),
            sa.ForeignKey("segments.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("rows", pg.JSONB, nullable=False),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
    )


def downgrade() -> None:
    for name in ("curated_rgroup_rows", "natural_marks", "drawn_segments"):
        op.drop_table(name)
