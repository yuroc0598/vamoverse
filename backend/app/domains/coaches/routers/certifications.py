from typing import Annotated

from fastapi import APIRouter, Path, status

from app.api.deps import CoachId, Database
from app.api.once import ONCE
from app.api.route import ApiRoute
from app.core.bodies import Complete
from app.domains.coaches.schemas import CertificationChanges, NewCertification
from app.domains.coaches.service import certifications
from app.domains.coaches.types import Certification

router = APIRouter(prefix="/coach", tags=["coach"], route_class=ApiRoute)
CertificationId = Annotated[str, Path(alias="certificationId")]


@router.get("/certifications", summary="Your certifications, expired ones included.")
async def list_certifications(db: Database, coach: CoachId) -> Complete[Certification]:
    return {"items": await certifications.list_certifications(db, coach)}


@router.post("/certifications", dependencies=[ONCE], status_code=status.HTTP_201_CREATED, summary="Add one of your certifications.")
async def add_certification(db: Database, coach: CoachId, cert: NewCertification) -> Certification:
    return await certifications.add_certification(db, coach, cert)


@router.patch("/certifications/{certificationId}", summary="Change one of your certifications. What you leave out stays as it is.")
async def change_certification(coach: CoachId, certification_id: CertificationId, changes: CertificationChanges) -> Certification:
    return await certifications.change_certification(coach, certification_id, changes)


@router.delete("/certifications/{certificationId}", status_code=status.HTTP_204_NO_CONTENT, summary="Remove one of your certifications.")
async def remove_certification(db: Database, coach: CoachId, certification_id: CertificationId) -> None:
    await certifications.remove_certification(db, coach, certification_id)
