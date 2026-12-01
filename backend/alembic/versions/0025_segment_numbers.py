"""segment numbers: a structure's fixed [nn] number (segment_numbers)

Revision ID: 0025
Revises: 0024

Curator test 2026-11-30 (owner: fixed numbers): the [nn] tags were positions in the review's
order, so a Build or a new pick moved every later number ("Built from [58]" then pointed at
another card). A structure's number is now given once and kept (marcus.core.numbers). No
backfill: the first read of a paper gives its structures the numbers they showed before (the
same order), so nothing a curator saw changes.

Downgrade: drops the numbers (the tags go back to positions).
"""

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql as pg

from alembic import op

revision = "0025"
down_revision = "0024"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "segment_numbers",
        sa.Column(
            "segment_id",
            pg.UUID(as_uuid=True),
            sa.ForeignKey("segments.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column(
            "paper_id",
            pg.UUID(as_uuid=True),
            sa.ForeignKey("papers.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("number", sa.Integer, nullable=False),
        sa.UniqueConstraint("paper_id", "number", name="uq_segment_numbers_paper_number"),
    )


def downgrade() -> None:
    op.drop_table("segment_numbers")
