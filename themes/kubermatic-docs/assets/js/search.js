{{$searchOptions := $.Param "searchOptions"}}

var searchModule = (function() {
  var getSearchOptions = function(searchField, searchResultsBox, searchError, searchResults) {
    var searchFirstRun = true;
    searchResults.hidden = true;
    var searchClient = algoliasearch(
      '{{$searchOptions.appId}}',
      '{{$searchOptions.searchKey}}'
    );

    var options = {
      searchClient: searchClient,
      indexName: '{{$searchOptions.indexName}}',
      searchFunction: function(helper) {
        if (searchFirstRun) {
          searchFirstRun = false;
          return;
        }

        var query = helper.state.query;
        searchResultsBox.setAttribute('aria-busy', query ? 'true' : 'false');
        if (query) {
          searchError.textContent = 'Searching...';
          searchError.hidden = !searchResults.hidden;
          searchResultsBox.classList.remove('search-results-box--hide');
        } else {
          searchError.hidden = true;
          searchResults.hidden = true;
          searchResultsBox.classList.add('search-results-box--hide');
        }

        helper.search();
      }
    };

    return options;
  }

  var customSearchBoxWidget = function(searchField, clearButton) {
    var renderSearchBox = function(renderOptions, isFirstRender) {
      if (isFirstRender) {
        searchField.addEventListener('input', function(event) {
          renderOptions.refine(event.target.value);
        });

        clearButton.addEventListener('click', function() {
          searchField.value = '';
          clearButton.hidden = true;
          renderOptions.clear();
          searchField.focus();
        });
      }

      searchField.value = renderOptions.query;
      clearButton.hidden = !renderOptions.query;
    };

    return instantsearch.connectors.connectSearchBox(renderSearchBox);
  }

  var initSearchProvider = function(searchField, searchResultsBox, clearButton) {
    var searchError = searchResultsBox.querySelector('.search-error');
    var searchResults = searchResultsBox.querySelector('.search-results');
    var search = instantsearch(getSearchOptions(searchField, searchResultsBox, searchError, searchResults));

    search.on('error', function(error) {
      console.error('Search request failed:', error);
      searchResultsBox.setAttribute('aria-busy', 'false');
      if (searchField.value) {
        searchError.textContent = 'Search is unavailable. Please try again.';
        searchError.hidden = false;
        searchResults.hidden = true;
        searchResultsBox.classList.remove('search-results-box--hide');
      }
    });
    search.on('render', function() {
      if (search.helper.lastResults && search.helper.lastResults.query === searchField.value) {
        searchError.hidden = true;
        searchResults.hidden = !searchField.value;
        searchResultsBox.setAttribute('aria-busy', 'false');
      }
    });

    var filterSection = searchField.dataset.filter;

    var searchBoxWidget = customSearchBoxWidget(searchField, clearButton);

    var sectionTmpl = filterSection ? '<div class="search-results-item-section">in <em>{{`{{`}}productSection{{`}}`}}</em></div>' : "";

    var hits = instantsearch.widgets.hits({
      container: '.search-results',
      templates: {
        item: '<a href="{{`{{`}}relpermalink{{`}}`}}" title="{{`{{`}}title{{`}}`}}" class="search-results-item"><div class="search-results-item-title">{{`{{{`}}_highlightResult.title.value{{`}}}`}}</div><div class="search-results-item-content">{{`{{{`}}_snippetResult.content.value{{`}}}`}}</div>' + sectionTmpl + '</a>',
        empty: '<span class="search-results-item">No results</span>',
      },
    });

    var widgets = [searchBoxWidget(), hits];

    if (filterSection) {
      widgets.unshift(instantsearch.widgets.configure({
        filters: 'productSection:' + filterSection
      }));
    }

    search.addWidgets(widgets);

    search.start();
  }

  var initSearch = function() {
    var searchBox = document.querySelector('.search-box');
    var searchField, searchResultsBox, searchResults, clearButton, trigger, dialog;
    var closing = false;

    if (!searchBox) return;
    trigger = searchBox.querySelector('#search-trigger');
    dialog = searchBox.querySelector('#search-dialog');
    searchField = searchBox.querySelector('.search-input');
    searchResultsBox = searchBox.querySelector('.search-results-box');
    searchResults = searchResultsBox.querySelector('.search-results');
    clearButton = searchBox.querySelector('.search-clear-icon');

    document.body.appendChild(dialog);

    if (typeof algoliasearch === 'undefined' || typeof instantsearch === 'undefined') {
      searchResultsBox.classList.remove('search-results-box--hide');
      searchResults.textContent = 'Search is unavailable. Please try again later.';
      searchField.disabled = true;
    } else {
      initSearchProvider(searchField, searchResultsBox, clearButton);
    }

    var openSearch = function() {
      if (closing) return;
      if (!dialog.open) {
        document.documentElement.classList.add('search-dialog-open');
        dialog.showModal();
        trigger.setAttribute('aria-expanded', 'true');
      }
      if (!searchField.disabled) searchField.focus();
    };

    var closeSearch = function() {
      closing = true;
      dialog.close();
      document.documentElement.classList.remove('search-dialog-open');
      trigger.setAttribute('aria-expanded', 'false');
      closing = false;
    };

    trigger.addEventListener('focus', openSearch);
    trigger.addEventListener('click', openSearch);
    trigger.addEventListener('keydown', function(event) {
      if (event.isComposing || (event.key !== 'Enter' && event.key !== ' ')) return;
      event.preventDefault();
      openSearch();
    });
    dialog.addEventListener('cancel', function(event) {
      event.preventDefault();
      closeSearch();
    });
    dialog.addEventListener('click', function(event) {
      if (event.target === dialog) closeSearch();
    });

    document.addEventListener('keydown', function(e) {
      var target = e.target;
      var isEditing = target instanceof HTMLElement &&
        (target.isContentEditable || target.matches('input, textarea, select, [role="textbox"]'));
      if (!isEditing && (e.ctrlKey || e.metaKey) && e.key === '/') {
        e.preventDefault();
        openSearch();
      }
    });
    dialog.addEventListener('keydown', function(e) {
      if (e.isComposing) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        closeSearch();
      } else {
        hitsFocus(e, searchField, searchResults);
      }
    });
  };

  var hitsFocus = function(event, searchField, searchResults) {
    var searchLinks = searchResults.querySelectorAll('a');
    var focusLinks = [].slice.call(searchLinks);
    var index = focusLinks.indexOf(document.activeElement);
    if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
        searchResults.hidden || searchResults.parentElement.getAttribute('aria-busy') === 'true' || !searchLinks.length ||
        searchResults.parentElement.classList.contains('search-results-box--hide')) return;

    if (event.key === 'ArrowUp' && index !== -1) {
      event.preventDefault();
      (index > 0 ? searchLinks[index - 1] : searchField).focus();
    } else if (event.key === 'ArrowDown' && (index !== -1 || document.activeElement === searchField)) {
      event.preventDefault();
      searchLinks[Math.min(index + 1, searchLinks.length - 1)].focus();
    } else if (event.key === 'Enter' && document.activeElement === searchField) {
      event.preventDefault();
      searchLinks[0].click();
    }
  };

  return {
    init: initSearch
  }
})();

pageReady(function() {
  searchModule.init();
});
