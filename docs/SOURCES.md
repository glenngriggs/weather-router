# Data sources

Every source was tried on December 30 and 31, 2026, and nearly all were tried again by a second checker with a new download. The full OpenStreetMap land file and the Protomaps map were not downloaded a second time.
Sizes and delays are what we measured. Delay means time after the start of the model run.
Requests with a date in them stop working when that run is deleted, so change the date to a recent one.
"Page" says whether a web page on another site can read the source directly.

## Wind

| Source | Working request | Size | Delay | Page | Kept |
| --- | --- | --- | --- | --- | --- |
| ECMWF IFS, 9 km, from Open-Meteo | `https://openmeteo.s3.amazonaws.com/data_run/ecmwf_ifs/2026/12/30/1200Z/meta.json`, then range reads of `wind_u_component_10m.om`, `wind_v_component_10m.om` and `wind_gusts_10m.om` beside it | 4.2 MB for Lake Michigan, 4 days | 7.0 h | yes | 90 days |
| HRRR, 3 km, from Open-Meteo | `https://openmeteo.s3.amazonaws.com/data_run/ncep_hrrr_conus/2026/12/30/1800Z/meta.json`, same file names | 2.5 MB for Lake Michigan, 48 h | 1.7 h | yes | 90 days |
| HRRR, newest hourly run, from Open-Meteo | `https://openmeteo.s3.amazonaws.com/data_spatial/ncep_hrrr_conus/latest.json` | one file per hour | first hour at 1.0 h | yes | 7 days |
| RRFS, 3 km, mainland US, from Open-Meteo | `https://openmeteo.s3.amazonaws.com/data_run/ncep_rrfs_conus/2026/12/30/1200Z/meta.json`, then `wind_speed_10m.om`, `wind_direction_10m.om` and `wind_gusts_10m.om` | 2.7 MB for one variable, Lake Michigan, 84 h | 9.0 h | yes | 90 days |
| RRFS, 13 km, North America and most of the Caribbean, from Open-Meteo | `https://openmeteo.s3.amazonaws.com/data_run/ncep_rrfs_north_america/2026/12/30/1200Z/meta.json`, same file names | whole speed file 38 MB | 8.8 h | yes | 90 days |
| RRFS from NOAA | `https://noaa-rrfs-ops-pds.s3.amazonaws.com/rrfs.20261230/12/rrfs.t12z.2dfld.3km.f006.conus.grib2.idx`, then the byte ranges it lists | 4.8 MB for one hour of wind and gust | 3.3 h for the last hour | yes | since August 2026 |
| HRRR from NOAA | `https://noaa-hrrr-bdp-pds.s3.amazonaws.com/hrrr.20261230/conus/hrrr.t12z.wrfsfcf12.grib2.idx`, then the byte ranges it lists | 6.1 MB for one hour of wind and gust | 1.8 h for hour 48 | yes | since July 2014 |
| ECMWF open data, 0.25 and 0.1 degree, Google copy | `https://storage.googleapis.com/ecmwf-open-data/20261230/12z/ifs/0p25/oper/20261230120000-24h-oper-fc.index`, then the byte ranges it lists | 0.25 degree: 60 MB for 5 days of wind without gusts, whole globe | 6.5 to 7.6 h, and 2 h more for 0.1 degree | yes | since July 2023, at 0.25 degree by February 2024, gusts since November 13, 2024, 0.1 degree since October 20, 2026 |
| GFS, from Open-Meteo | `https://openmeteo.s3.amazonaws.com/data_run/ncep_gfs013/2026/12/30/1200Z/meta.json` | whole wind file 518 MB, read in parts | 5.5 h | yes | 90 days |
| ECMWF AIFS, from Open-Meteo | `https://openmeteo.s3.amazonaws.com/data_run/ecmwf_aifs025_single/2026/12/30/1200Z/meta.json` | 5.6 MB for one variable over the North Atlantic | 5.7 h | yes | 90 days |
| ECMWF ensemble, 51 members, from dynamical.org | `https://dynamical-ecmwf-ifs-ens.s3.us-west-2.amazonaws.com/`, opened by name with the `dynamical-catalog` package: `ecmwf-ifs-ens-forecast-15-day-0-25-degree` | 23 MB for Lake Michigan, 188 MB for the Canaries to Antigua | 8.4 to 8.7 h, 00 UTC run only | yes | since October 2020 |
| HRRR archive from dynamical.org | same package: `noaa-hrrr-forecast-48-hour` and `noaa-hrrr-analysis` | 39 to 46 MB for one Great Lakes run | 1.8 h | yes | forecasts since July 2018, analyses since October 2014 |
| Past ECMWF IFS, 9 km, hourly, from Open-Meteo, for races outside HRRR | `https://openmeteo.s3.amazonaws.com/data/ecmwf_ifs/wind_u_component_10m/year_2022.om`, and `chunk_934.om` for 21 days after 2022, read in parts | 1 MB for a race | not needed | no | since 2017 |

HRRR and NOAA's own RRFS files give wind along their map grid, so it has to be turned to true north. RRFS from Open-Meteo is already true.

Gusts have no value at hour 0 in the ECMWF files. The 9 km ones have gusts for every other hour of the wind. The 0.25 degree ones from Open-Meteo (`ecmwf_ifs025`) have them from hour 3 to 90 and from 150 to 360, and none from 93 to 144, where ECMWF calls them `10fg3` instead of `10fg`. This was the same in 20 runs from October 10, 2026 to January 1, 2027. Up to hour 90 they cover only the last hour of each 3 hour step, and from 150 on all 6 hours. The 13 km GFS set and AIFS have no gusts at all. HRRR and RRFS gusts are for that moment, not the peak over the hour. Over water they are often hardly above the wind: on December 31, 2026 buoys measured gusts of 1.29 to 1.33 times the wind, HRRR had 1.08 to 1.14 and RRFS 1.10. So the site raises them to at least 1.3 times the wind, which is what buoys measured in 19 storms (https://vos.noaa.gov/MWL/fall_02/Gust.pdf) and what the WMO gives for the open sea (WMO/TD-No. 1555, table 1.1). In the ensemble, gusts up to 90 hours cover only the last hour of each 3 hour step, so gust limits are weaker there. The ensemble has no gusts from April 1 to November 12, 2024.

ECMWF runs from 06 and 18 UTC stop at 144 hours. Only the 00 and 12 UTC runs reach 15 days.

### Past wind

| Source | Working request | What it holds | Since |
| --- | --- | --- | --- |
| Single runs from Open-Meteo | the `data_run` rows above | whole forecasts, but files disappear after about 93 days | September 28, 2026 when we looked on December 31 |
| Long HRRR series from Open-Meteo | `https://openmeteo.s3.amazonaws.com/data/ncep_hrrr_conus/wind_u_component_10m/chunk_3446.om`, read in parts. The number is the hours since 1970, divided by 145 | hour 0 of the run of every hour, along the model's own grid | about May 2023 |
| Long ECMWF 9 km series from Open-Meteo | the same with `ecmwf_ifs`, 504 hours in a file | hours 0 to 5 of each run | 2017 |
| Long ECMWF 0.25 degree series from Open-Meteo | the same with `ecmwf_ifs025`, 104 steps of 3 hours in a file | the first hours of each run | February 2024 |
| HRRR forecasts of 48 hours from dynamical.org | the address is in `https://stac.dynamical.org/noaa-hrrr-forecast-48-hour/collection.json` | whole forecasts, 1 file for each run and part of the map | July 2018 |

On October 1, 2026 the long series held the same numbers as the single runs. The HRRR series and the dynamical.org forecasts were within 0.07 m/s of NOAA's own files at three times between 2023 and 2026.

## Measured wind

| Source | Working request | Size | Delay | Page |
| --- | --- | --- | --- | --- |
| NDBC, last 45 days | `https://www.ndbc.noaa.gov/data/realtime2/44013.txt` | 607 kB, or read the first 16 kB | 25 to 40 min | no |
| NDBC, past years | `https://www.ndbc.noaa.gov/data/historical/stdmet/44013h2025.txt.gz` | 802 kB for a year | about two months after the year ends | no |
| NDBC, months of this year | `https://www.ndbc.noaa.gov/data/stdmet/Jan/4401312026.txt.gz` | 70 kB for a month | about 9 days after the month ends | no |
| NDBC, all stations for one hour | `https://www.ndbc.noaa.gov/data/hourly2/hour_05.txt` | about 480 kB, 24 files a day | under an hour | no |
| NDBC anemometer heights | `https://www.ndbc.noaa.gov/data/stations/buoyht.txt`, `https://www.ndbc.noaa.gov/data/stations/cmanht.txt`, `https://www.ndbc.noaa.gov/data/stations/non_ndbc_heights.txt` | 143 kB in total | none | no |
| NOAA CO-OPS | `https://api.tidesandcurrents.noaa.gov/api/prod/datagetter?station=9087044&product=wind&date=latest&units=metric&time_zone=gmt&format=json` | 180 bytes | 8 to 15 min | yes |

No Great Lakes buoy reports wind in winter, because they are taken out of the water. Shore and tower stations still do.
CO-OPS often answers with an error, so it is never the only source.

The archived wind of the races can be corrected with these stations (`boats/races/tools/correct_race_wind.py`). It writes `<race>.measured.wind` next to the wind file.
The lists of past files, `https://www.ndbc.noaa.gov/data/historical/stdmet/` and `https://www.ndbc.noaa.gov/data/stdmet/Jul/`, show which files exist. The newest month is named `46088.txt` until NDBC has checked it. The Canadian buoys have no past files there.
A station needs a known sensor height, ground at most 15 m above the water, and open water in a third of all directions. Speeds go to 10 m with a power of 0.11.
At each hour, measured minus model wind is spread over the grid with a weight that falls with distance (15 miles, and a trust of 0.4). Both numbers were chosen by leaving out one station at a time.
At left out stations the vector error on the Great Lakes and off San Francisco falls from 5.54 to 5.30 kn. In the Salish Sea it rises from 5.79 to 5.89 kn, so there the correction is not an improvement.

## Waves

| Source | Working request | Size | Delay | Page |
| --- | --- | --- | --- | --- |
| ECMWF waves, 9 km, from Open-Meteo | `https://openmeteo.s3.amazonaws.com/data_run/ecmwf_wam/2026/12/30/1200Z/meta.json`, then `wave_height.om`, `wave_direction.om`, `wave_period.om` and `wave_peak_period.om` | about 1 MB for one hour of three variables, US East Coast and Bahamas, measured on the hourly files | 6.4 h | yes |
| GFS-Wave, with wind waves and swell apart, from Open-Meteo | `https://openmeteo.s3.amazonaws.com/data_run/ncep_gfswave016/2026/12/30/1200Z/meta.json` | 45 to 76 MB for a whole file, read in parts | 5.3 h | yes |
| Great Lakes waves (GLWU) | `https://nomads.ncep.noaa.gov/cgi-bin/filter_glwu.pl?dir=%2Fglwu.20261231&file=glwu.grlc_2p5km.t07z.grib2&var_HTSGW=on&var_PERPW=on&var_DIRPW=on&lev_surface=on` | 19.9 MB for height, period and direction, 150 hours | about 0.5 h | no |
| Past waves for the races (ERA5), half a degree | `https://openmeteo.s3.amazonaws.com/data/copernicus_era5_ocean/`, variables `wave_height`, `wave_direction` and `wave_period` | read in parts | not needed | no |

GFS-Wave at 1/6 degree covers 15 S to 52.5 N and has no values in the Great Lakes or most US bays. The 0.25 degree set writes 0 where it has no data, so a period of 0 means missing.
`wave_period` is the mean period in the ECMWF files and the peak period in the GFS files. Compare the GFS one with ECMWF's `wave_peak_period`.
ECMWF waves have values on all five Great Lakes. On December 31, 2026 they matched GLWU with a correlation of 0.87, but were 0.4 m too low where GLWU had more than 1 m.
In ERA5 `wave_period` is the energy period, and `wave_peak_period` stops in 2024. Lake waves over 1 m are 0.4 m too low in it. In the Salish Sea and Denmark its grid is too coarse, so there the waves of past races come from the wind and the way over open water (`boats/races/tools/wave_growth.py`). We could not check them for Denmark.
GLWU keeps about two days and we found no archive, so lake waves can only be backtested on runs we save from now on.

## Current

| Source | Working request | Size | Delay | Page |
| --- | --- | --- | --- | --- |
| NOAA coastal and Great Lakes models (OFS), files on a plain grid | `https://noaa-nos-ofs-pds.s3.amazonaws.com/cbofs/netcdf/2026/12/30/cbofs.t12z.20261230.regulargrid.f001.nc`, read in parts | 1.7 MB for one hour, Chicago to Mackinac, without the rows that are all land | 1.1 to 4.4 h | yes |
| Global current from Copernicus, through Open-Meteo | `https://openmeteo.s3.amazonaws.com/data_run/meteofrance_currents/2026/12/30/0000Z/ocean_u_current.om` and `ocean_v_current.om` beside it | 4.4 MB for Newport to Bermuda, 10 days | 12 h, one run a day | yes |
| Past current, open ocean (HYCOM) | `https://ncss.hycom.org/thredds/ncss/GLBy0.08/expt_93.0?var=water_u&var=water_v&north=42&south=32&west=288&east=297&time=2022-06-17T18:00:00Z&vertCoord=0&accept=netcdf4` | 0.1 MB for one time, Newport to Bermuda | not needed | no |
| Past current, Salish Sea (SSCOFS) | `https://noaa-nos-ofs-pds.s3.amazonaws.com/sscofs/netcdf/2025/05/24/sscofs.t15z.20250524.fields.n003.nc`, read in parts. The archive starts on 31 December 2024 | 13 MB for one hour of the surface | not needed | no |
| Past current, coasts and lakes (NCEI) | `https://www.ncei.noaa.gov/thredds/catalog/model/model.html` | up to 181 MB a file | 8 days | yes, but too slow for the site |

NOAA keeps the plain grid files of the coastal models, with all forecast hours, from March 2026 on. Between September 2024 and then there are only stray days.

The robots file of `ncss.hycom.org` closes its data folders to all programs, so the backtest does not use HYCOM.

The Gulf of Maine, northern Gulf and West Coast models have a plain grid file only every 3 hours. Runs end after 48 hours (Chesapeake, Delaware, Tampa, San Francisco, northern Gulf, Cook Inlet), 72 hours (Gulf of Maine, Salish Sea, West Coast) or 120 hours (lakes).

SalishSeaCast (`https://salishsea.eos.ubc.ca/erddap`) has older currents, but its robots file closes all data addresses to programs, so it is not used. For races before 2025, the tide is fitted to two years of SSCOFS and predicted back (`boats/races/tools/predict_race_tide.py`). That leaves out what wind and rivers do on the day.

No NOAA coastal model covers Long Island Sound, Block Island, Narragansett Bay, the Atlantic coast between the Chesapeake and Florida, the Florida Straits, the Bahamas, Puerto Rico or Hawaii. The global current is used there. It is too coarse for bays and matched current meters poorly at Miami and Port Everglades, so the site warns about it near shore. Its tides run early, by a different amount at each place. In late December 2026 it fitted NOAA's coastal models at five places best when moved 0.5 to 1 hour later, current meters off Cape Henry and in Delaware Bay 0.5 to 1.5 hours, and NOAA's tide predictions in eastern Long Island Sound 0.5 to 2.25 hours. We do not know why, so we move nothing, and the site says so. We found no past current for the Great Lakes or bays before 2016.

## Land, depth and map

| Source | Working request | Size | Updated | Page |
| --- | --- | --- | --- | --- |
| OpenStreetMap land, full detail | `https://osmdata.openstreetmap.de/download/land-polygons-complete-4326.zip` | 930 MB | daily | no |
| OpenStreetMap land, simplified | `https://osmdata.openstreetmap.de/download/simplified-land-polygons-complete-3857.zip` | 24 MB | daily | no |
| OpenStreetMap lake outlines | `https://overpass-api.de/api/interpreter?data=[out:json];rel(1205149);out%20tags;` for Lake Michigan, 1205151 for Lake Huron, with `out geom` for the shape | 4.4 and 26.4 MB | within minutes | yes |
| OpenStreetMap extracts from Geofabrik, for rivers, lakes, lagoons and dams | `https://download.geofabrik.de/north-america/us/ohio-latest.osm.pbf`, the same for 31 more states and territories, `north-america/canada/ontario-latest.osm.pbf`, and `central-america-latest.osm.pbf` for the Bahamas and the Caribbean | 11.1 GB for all | daily | no |
| OpenStreetMap breakwaters, piers, lighthouses, rocks, platforms, wind turbines, towers and beacons | `https://overpass-api.de/api/interpreter?data=...` with the questions in `map/src/weather_router_map/obstacles.py`, one box of up to 10 by 10 degrees at a time | 420 MB for two questions in 66 boxes | within minutes | no |
| NOAA BlueTopo depth | `https://noaa-ocs-nationalbathymetry-pds.s3.amazonaws.com/?list-type=2&prefix=BlueTopo/_BlueTopo_Tile_Scheme/` | about 5 MB a tile | weekly to monthly | yes |
| NOAA charts (ENC) | `https://www.charts.noaa.gov/ENCs/All_ENCs.zip` for all of them, with the list in `ENCProdCat.xml` beside it | 790 MB | weekly | no |
| NCEI Great Lakes depth | `https://www.ngdc.noaa.gov/mgg/greatlakes/michigan/data/geotiff/michigan_lld.geotiff.tar.gz` | 47 MB for Lake Michigan | fixed, 2012 | yes |
| GEBCO 2026 depth | `https://dap.ceda.ac.uk/thredds/dodsC/bodc/gebco/global/gebco_2026/ice_surface_elevation/netcdf/GEBCO_2026.nc.dds` | 13 MB for the Bahamas | yearly | yes |
| Map tiles from Protomaps | `https://build.protomaps.com/20261230.pmtiles`, read in parts with `pmtiles extract` | 45 MB for the world down to zoom 6 | daily, one week kept | no |
| World Magnetic Model 2025 | `https://www.ncei.noaa.gov/sites/default/files/2024-12/WMM2025COF.zip` | 43 kB | every 5 years, valid to the end of 2029 | yes |
| Place names from GeoNames | `https://download.geonames.org/export/dump/US.zip`, and one file for each other country | 70 MB for the US, about 130 MB for all | daily | no |

OpenStreetMap counts the Great Lakes as land, so the lakes are cut out with their own outlines. Pick them by number, not by name. The rivers between the lakes are separate.

No free depth source is good enough to clear a route across the Bahamas banks. Apart from Bimini and part of the bank near it, NOAA's charts there are at 1:700,000 or coarser. BlueTopo's tiles there hold guesses that can be off by about 310 m, so cells are dropped by their stated uncertainty.
BlueTopo heights are not measured from the level charts use, so they have to be converted. In the Great Lakes they are heights above a land datum.
The NCEI lake grid was more than 1 m deeper than the chart at 58 percent of the soundings near Mackinac, so it is not safe near shore.

## Warnings and storms

| Source | Working request | Size | Delay | Page |
| --- | --- | --- | --- | --- |
| NWS marine alerts | `https://api.weather.gov/alerts/active?region_type=marine` | 1.4 MB, 73 kB compressed | live | yes |
| NWS offshore forecasts as text | `https://api.weather.gov/products/types/OFF/locations/NT5`, and the same for NT1, NT2, NT3, NT4, PZ5, PZ6, PZ7, PZ8, HFO, AER, AFG, AJK and ALU | 141 kB for all 14 | new text about every 6 h | yes |
| NWS marine zone shapes | `https://mapservices.weather.noaa.gov/static/rest/services/nws_reference_maps/nws_reference_map/MapServer/5?f=json`, layer 6 for the offshore zones, asked only for the box of the route | about 13 kB, Newport to Bermuda | changes once or twice a year | yes |
| NHC storm map service | `https://mapservices.weather.noaa.gov/tropical/rest/services/tropical/NHC_tropical_weather_summary/MapServer/15/query?where=1%3D1&outFields=*&f=geojson` | 42 bytes with no storm | not measured, no storm was active | yes |
| Storm advisories as text | `https://api.weather.gov/products/types/TCM` | not measured | about every 6 h in a storm | yes |
| NHC past storms | `https://www.nhc.noaa.gov/gis/forecast/archive/al142024_5day_020.zip`, `https://www.nhc.noaa.gov/gis/forecast/archive/al142024_fcst_020.zip` | 41 and 78 kB | not needed | no |
| Thunderstorm chance (NBM) | `thunderstorm_probability` in the Open-Meteo bucket, every 3 hours up to 192 hours ahead | read in parts | not measured | yes |

The alerts feed leaves out offshore gale, storm and hurricane warnings outside Alaska, so the offshore text is read as well.
The Bahamas, the Caribbean islands and other foreign coasts have no NWS coastal warnings, and the site must say so.
The NHC website answers simple tools but refuses web pages, so its files are fetched ahead of time. The live storm layers still have to be checked when a storm forms.
The thunderstorm chance covers the mainland US coasts, the Great Lakes and Nassau. It does not cover Bermuda or the eastern Caribbean.
NOAA's own NBM files store every second row in reverse, and ecCodes does not turn those rows.

## Race results

Only the year, boat type, sail or hull number, course, distance, start and finish time, elapsed time and number of crew are kept. No names, ratings or corrected times. These pages are read offline, so delay does not matter.

| Source | Working request | Size |
| --- | --- | --- |
| Port Huron to Mackinac | `https://bycmack.com/past-results/year.cfm?year=2025&by=class` | 522 kB |
| Swiftsure | `https://www.swiftsure.org/wp-content/uploads/2024/05/2024-Swiftsure-International-Yacht-Race-Results.pdf` | 59 kB |
| Round the County | `https://roundthecounty.com/pastRTCresults/rtc2022.html` | 116 kB |
| Race to Alaska | `https://r2ak.com/chelcie-papers/` | 222 kB |
| Southern Straits | `https://www.wvyc.ca/on-the-water/racing/southern-straits` | 126 kB |
| Class40 | `https://www.class40.com/courses/saison-2026/route-du-rhum-destination-guadeloupe-2026` | 184 kB |

Read the distance from each race page, since courses change. Swiftsure's Juan de Fuca course went from 78.7 to 75.2 miles in 2024. Class40 needs written permission to copy its content, so only single times are taken.

Chicago to Mackinac times come from `https://cycracemanagement.com/results?year=2025`. The page blocks scripts, so they were copied through a normal browser. The owner of this repo has confirmed that they may be used.

Not used: YB Tracking's terms forbid it, and jibeset.net asks not to be crawled.

## Licenses and credits

| Data | License | Credit |
| --- | --- | --- |
| Open-Meteo | CC BY 4.0 | "Weather data by Open-Meteo.com" with a link, a link to the license, and a note that the data was changed |
| ECMWF | CC BY 4.0 and ECMWF terms | "Based on data and products of the European Centre for Medium-Range Weather Forecasts (ECMWF)" |
| dynamical.org | CC BY 4.0 | "ECMWF IFS ENS forecast data processed by dynamical.org from ECMWF Open Data." and "NOAA NWS NCEP HRRR data processed by dynamical.org from NOAA Open Data Dissemination archives." |
| ERA5 waves, for the races | CC BY 4.0, through Open-Meteo | "Generated using Copernicus Climate Change Service information 2026", a link to doi.org/10.24381/cds.adbb2d47, and that neither the European Commission nor ECMWF is responsible for any use of it |
| NOAA's own HRRR files, for the races | public domain | as NOAA below |
| Copernicus current | Copernicus Marine license, passed on by Open-Meteo under CC BY 4.0 | "Generated using E.U. Copernicus Marine Service Information", easy to see on the page that shows the data, with links to doi.org/10.48670/moi-00016 and doi.org/10.48670/moi-00017 |
| NOAA | public domain or CC0 | Credit NOAA, and do not present changed data as the original |
| NOAA charts (ENC), used for the folder `noaa-charts` | free, under [NOAA's ENC user agreement](https://www.charts.noaa.gov/ENCs/ENC_Agreement.shtml) | see below |
| OpenStreetMap, also in the Protomaps map and the Geofabrik extracts | ODbL | "OpenStreetMap contributors" with a link to openstreetmap.org/copyright. The land file we make from it stays under ODbL and is labeled so |
| Time zone borders inside `@photostructure/tz-lookup`, from timezone-boundary-builder | ODbL | made from OpenStreetMap, so the credit above covers them |
| GeoNames, for `web/src/places/places.json` | CC BY 4.0 | "Place names by GeoNames" with a link to geonames.org, a link to the license, and a note that the data was changed |
| World Magnetic Model 2025 | public domain | "World Magnetic Model 2025, NOAA NCEI" |
| GEBCO | public domain | "GEBCO Bathymetric Compilation Group 2026 (2026). The GEBCO_2026 Grid - a continuous terrain model for oceans and land at 15 arc-second intervals. doi:10.5285/4f68d5c7-45eb-f999-e063-7086abc036fa", not for navigation |
| BlueTopo | CC0, some tiles CC BY 4.0 | NOAA Office of Coast Survey, and GMRT for the CC BY tiles |
| B612 font | SIL Open Font License 1.1 | license file shipped with the font |

### NOAA charts

The files in `noaa-charts` are made from NOAA ENC charts. They are not official charts and do not replace them. NOAA's agreement, read on December 31, 2026, says this about copies and about products made from the charts:

> Copying of the NOAA ENCs to any other server or location for further distribution is discouraged unless the following guidelines are followed: 1) this User Agreement is displayed and accepted by anyone accessing the NOAA ENCs, and 2) a reference to this Web site is included so that anyone accessing the NOAA ENCs is advised of their origin. If these NOAA ENC's are incorporated into any other product in a form other than as provided by NOAA, the producer of that product assumes full liability and must adhere to conditions described in the paragraph above concerning copying.

The owner of this repo has accepted this agreement. The page keeps to it like this. Choosing a depth shows the whole agreement, which is word for word in `web/src/page/nauticalChartAgreement.txt`, with a link to [NOAA's chart site](https://nauticalcharts.noaa.gov/charts/noaa-enc.html). Nothing from the folder is loaded before the visitor has accepted it. The browser remembers the date of the text that was accepted. If NOAA changes its words, copy the new text and change `AGREEMENT_DATE` in `web/src/page/settings.ts`, and everybody is asked again. Whoever publishes a copy of this site takes on the same liability, or leaves the folder out.
