import os

os.environ.update(LOG_SINK="off", VAMO_SEED_SILENT="1")

from scripts.seed.runner import main

main()
