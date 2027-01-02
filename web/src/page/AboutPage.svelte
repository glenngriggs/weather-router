<script lang="ts">
  import fontLicense from '@fontsource/b612/LICENSE?url';
  import { BOATS, errorOf } from './boats';

  const checked = BOATS.filter(({ check }) => check.error !== null);
  const names = new Intl.ListFormat('en-US');
  const notChecked = names.format(
    BOATS.filter(({ check }) => check.error === null).map(({ name }) => name),
  );
</script>

<header class="bar">
  <h1>About</h1>
  <p><a href="#chart">Back to the chart</a></p>
</header>
<main class="about" id="main" tabindex="-1">
  <p>
    This page finds a route for a sailboat through the forecast wind, waves and current. It was made
    for fast trimarans first. It is free, has no accounts and does not follow you. Your settings
    stay in this browser. The page asks only the sources below for data, and a warning service then
    sees the area of your route.
  </p>
  <p>
    <b>It is a planning tool. It replaces neither a chart nor a lookout.</b> Forecasts miss squalls and
    thunderstorms. Those are what capsize multihulls, and they can knock down a boat with a keel.
  </p>

  <h2>What it does not check</h2>
  <ul class="list">
    <li>
      <b>Depth is not checked unless you choose a least depth in the settings,</b> and then only in US
      waters. Without it a route can go right over rocks, wrecks, bars and shoals that are always under
      water. Check every leg on a chart.
    </li>
    <li>
      <b>A least depth does not make a route safe.</b> It keeps out of water that NOAA’s charts show as
      shallower at low water, without a margin for tide, waves or the boat. Rocks between the soundings,
      shoals that have moved and mistakes of old surveys are not on the charts. Where there is no chart,
      or only one coarser than 1:150,000, the depth is not checked, and the route says so. If you choose
      less than the boat draws with its board down, the board has to be partly up in such water, and the
      rudder where it would touch. The speeds of boats with a board are for the board down. A boat with
      a fixed keel can run aground there, and the page then says so.
    </li>
    <li>
      <b>The banks of the Bahamas and the Caribbean are only known roughly.</b> The page warns if a route
      crosses them but does not keep off. The depths are from GEBCO, which is too coarse near shore to
      find a safe way. The reefs of Bermuda are in no file at all.
    </li>
    <li>
      <b>Rocks and islets can be missing.</b> Land comes from OpenStreetMap, and what is not drawn there
      is not here either. We have the coast in detail, with rocks that show at low tide, islets, breakwaters,
      long piers and wind turbines, for the US with the Great Lakes, Alaska and Hawaii, the Bahamas, the
      Caribbean, Bermuda, the Azores, the Canary Islands, the English Channel and the coast from there
      to Lisbon.
    </li>
    <li>
      <b>All other coasts are rough.</b> Rocks and piers off the shore are left out there, so a route
      can go right over them. The coast lies up to about 200 meters too far out, so harbors and passages
      less than about 200 meters wide are closed.
    </li>
    <li>
      <b>Some rivers and harbors count as land.</b> We have those behind the coast only for the US, Ontario,
      Central America, the Bahamas and the Caribbean. The St Lawrence is closed between Cornwall and Quebec.
    </li>
    <li>
      Buoys, moorings, floating piers, posts and beacons beside a channel, traffic, fishing gear,
      cables, bridges and closed waters are not checked either.
    </li>
    <li>
      Warnings come from the US weather service only. There are none here from other countries and
      none for the high seas. Offshore it warns of gales, storms and hurricanes, not of squalls.
    </li>
    <li>
      Storms come from the US National Hurricane Center only. Cyclones outside its waters, such as
      those of the western Pacific, the Indian Ocean and the southern half of the earth, are not
      here.
    </li>
    <li>
      When the hurricane center stops its advisories for a storm that is still strong, this site can
      warn of it for only about 9 more hours.
    </li>
    <li>
      The chance of thunderstorms comes from a forecast for the US and nearby waters, about a week
      ahead.
    </li>
    <li>
      The wind is that of the models as they are, but for two steady habits of HRRR, see below. What
      else the models do wrong is not corrected.
    </li>
    <li>
      Surfing down waves is not in the boat speeds, and neither are waves from the side and from
      behind. Only waves from ahead slow the boat.
    </li>
  </ul>

  <h2>How accurate it was in our tests</h2>
  <p>
    Boat speeds are worked out from each boat's published specs and checked against public race
    results where we could find enough. We do not use ORC data or handicap ratings, so real boats
    may be faster or slower.
  </p>
  <p>
    <b>No boat has passed our own bar.</b> A boat gets a grade if its race times are predicted within
    10 percent on average, over at least 5 races, if we find a route for every race that real boats finished,
    and if its weight and its board or keel are known well enough. Until then it is listed with no grade
    and its real error.
  </p>
  <table aria-label="Error of predicted race times">
    <thead>
      <tr>
        <th scope="col" class="text">Boat</th>
        <th scope="col">Races</th>
        <th scope="col" class="text">Average error of the time</th>
      </tr>
    </thead>
    <tbody>
      {#each checked as { id, name, check } (id)}
        <tr>
          <th scope="row" class="text">{name}</th>
          <td>{check.races.length}</td>
          <td class="text">{errorOf(check)}</td>
        </tr>
      {/each}
    </tbody>
  </table>
  <p>
    Not checked, because we found too few results: {notChecked}. For them nobody knows how far off
    the times are.
  </p>
  <p>
    These errors hold the forecast, the boat and the crew together. With a real forecast days ahead
    they are larger. In all but light wind the trimarans did worse against their tables than the two
    boats with one hull did in the same races, and we do not know why.
  </p>
  <p>
    The search for the route itself was at most 0.3 percent slower than a second, simpler solver on
    134 made up winds. Every route is then sailed again minute by minute by a separate simulator,
    and the arrival time you see comes from that.
  </p>
  <p>
    <b>Near patchy calms the time is only good to about an hour,</b> even if the forecast is right. A
    few minutes decide there whether the boat gets through before the wind dies. On one passage of 45
    hours a start 20 minutes later arrived about 40 minutes sooner.
  </p>
  <p>
    Tables of departures and the ensemble use quick searches. On 107 real cases their routes took
    0.4 percent longer on average than the full search, and 4.4 percent at most.
  </p>

  <h2>What we correct in the wind</h2>
  <p>
    HRRR has steady habits. On the Great Lakes its wind is turned too far clockwise, so we turn it
    back by 8.4 degrees. On the West Coast it has too much wind, so we take off 6.4 percent. We
    learned this from buoys and shore stations of past years. In five weeks of autumn 2026 that it
    was not learned from, it made the error of the wind smaller in every week, by about 4 percent.
  </p>
  <p>
    <b>That test was only on Lake Michigan and from San Francisco to Santa Barbara.</b> We also use it
    on the other Great Lakes and the rest of the West Coast, where it is not proven. The correction grows
    over the first 6 hours of a forecast and fades over the last 30 miles inside the edge of its region,
    so that the wind does not jump. Gusts of the model are not lowered.
  </p>
  <p>
    Point at the route, or move the time below the chart, to see the raw wind next to the corrected
    one. You can switch the correction off in the settings. All other regions and models stay raw,
    and so does the check of the forecast against buoys.
  </p>

  <h2>Where the data comes from</h2>
  <ul class="list">
    <li>
      Wind, waves, currents and thunderstorms:
      <a href="https://open-meteo.com/">Weather data by Open-Meteo.com</a>,
      <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>, cut and packed by us. It
      carries HRRR, RRFS, GFS and the National Blend of Models of NOAA, and the models of ECMWF.
    </li>
    <li>
      Based on data and products of the European Centre for Medium-Range Weather Forecasts (<a
        href="https://www.ecmwf.int/"
      >
        ECMWF
      </a>), CC BY 4.0, changed by us.
    </li>
    <li>
      Ensemble: ECMWF IFS ENS forecast data processed by
      <a href="https://dynamical.org/">dynamical.org</a> from ECMWF Open Data. The backtest and the correction
      of HRRR used NOAA NWS NCEP HRRR data processed by dynamical.org from NOAA Open Data Dissemination
      archives. CC BY 4.0, changed by us.
    </li>
    <li>
      The race checks used HRRR files from <a href="https://www.noaa.gov/">NOAA</a> itself. Their
      waves come from ERA5: Generated using Copernicus Climate Change Service information 2026,
      <a href="https://doi.org/10.24381/cds.adbb2d47">doi.org/10.24381/cds.adbb2d47</a>, through
      Open-Meteo.com, CC BY 4.0, changed by us. Neither the European Commission nor ECMWF is
      responsible for any use of this information.
    </li>
    <li>
      Ocean currents: Generated using E.U. Copernicus Marine Service Information,
      <a href="https://doi.org/10.48670/moi-00016">doi.org/10.48670/moi-00016</a> and
      <a href="https://doi.org/10.48670/moi-00017">doi.org/10.48670/moi-00017</a>.
    </li>
    <li>
      Currents on US coasts and the Great Lakes, and waves on the Great Lakes:
      <a href="https://www.noaa.gov/">NOAA</a>. We changed the form of this data. It is not an
      official NOAA product.
    </li>
    <li>
      Warnings and storms: <a href="https://www.weather.gov/marine/">National Weather Service</a>
      and
      <a href="https://www.nhc.noaa.gov/">National Hurricane Center</a>.
    </li>
    <li>
      Buoys: <a href="https://www.ndbc.noaa.gov/">NOAA National Data Buoy Center</a> and NOAA CO-OPS.
    </li>
    <li>
      Map and land:
      <a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a>, ODbL,
      tiles by
      <a href="https://protomaps.com/">Protomaps</a>. The land file we made from it is under the
      ODbL too.
    </li>
    <li>
      Shallow water, if you choose a least depth:
      <a href="https://nauticalcharts.noaa.gov/charts/noaa-enc.html">NOAA’s electronic charts</a>,
      changed by us and used under NOAA’s agreement. These are not official charts and do not
      replace them.
    </li>
    <li>
      Banks of the Bahamas and the Caribbean: GEBCO Bathymetric Compilation Group 2026 (2026). The
      GEBCO_2026 Grid - a continuous terrain model for oceans and land at 15 arc-second intervals.
      <a href="https://doi.org/10.5285/4f68d5c7-45eb-f999-e063-7086abc036fa">
        doi:10.5285/4f68d5c7-45eb-f999-e063-7086abc036fa
      </a>. Not for navigation.
    </li>
    <li>
      Place names by <a href="https://www.geonames.org/">GeoNames</a>,
      <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>, changed by us.
    </li>
    <li>Time zones: made from OpenStreetMap, ODbL.</li>
    <li>Magnetic north: World Magnetic Model 2025, NOAA NCEI.</li>
    <li>Typeface: B612, <a href={fontLicense}>SIL Open Font License 1.1</a>.</li>
  </ul>
  <p>
    The code is free under the GPL, version 2:
    <a href="https://github.com/glenngriggs/weather-router">
      github.com/glenngriggs/weather-router
    </a>. The notes there say how each part works and how it was tested. The license texts of the
    site and of the libraries inside it are in
    <a href="{import.meta.env.BASE_URL}licenses.txt">one file</a>.
  </p>
</main>
