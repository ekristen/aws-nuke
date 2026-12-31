package resources

import (
	"context"
	"testing"

	"github.com/gotidy/ptr"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"

	"github.com/aws/aws-sdk-go-v2/service/customerprofiles"
	profilestypes "github.com/aws/aws-sdk-go-v2/service/customerprofiles/types"
)

type mockCustomerProfilesDomainClient struct {
	mock.Mock
}

func (m *mockCustomerProfilesDomainClient) ListDomains(ctx context.Context, params *customerprofiles.ListDomainsInput,
	_ ...func(*customerprofiles.Options)) (*customerprofiles.ListDomainsOutput, error) {
	args := m.Called(ctx, params)
	return args.Get(0).(*customerprofiles.ListDomainsOutput), args.Error(1)
}

func (m *mockCustomerProfilesDomainClient) DeleteDomain(ctx context.Context, params *customerprofiles.DeleteDomainInput,
	_ ...func(*customerprofiles.Options)) (*customerprofiles.DeleteDomainOutput, error) {
	args := m.Called(ctx, params)
	return args.Get(0).(*customerprofiles.DeleteDomainOutput), args.Error(1)
}

// Test_Mock_CustomerProfilesDomain_List_Paginates verifies the hand-written pagination loop,
// because the SDK does not generate a paginator for ListDomains.
func Test_Mock_CustomerProfilesDomain_List_Paginates(t *testing.T) {
	a := assert.New(t)
	svc := new(mockCustomerProfilesDomainClient)

	svc.On("ListDomains", mock.Anything, mock.MatchedBy(func(in *customerprofiles.ListDomainsInput) bool {
		return in.NextToken == nil
	})).Return(&customerprofiles.ListDomainsOutput{
		Items:     []profilestypes.ListDomainItem{{DomainName: ptr.String("first")}},
		NextToken: ptr.String("page-2"),
	}, nil).Once()
	svc.On("ListDomains", mock.Anything, mock.MatchedBy(func(in *customerprofiles.ListDomainsInput) bool {
		return in.NextToken != nil && *in.NextToken == "page-2"
	})).Return(&customerprofiles.ListDomainsOutput{
		Items: []profilestypes.ListDomainItem{{DomainName: ptr.String("second"), Tags: map[string]string{"Environment": "test"}}},
	}, nil).Once()

	lister := CustomerProfilesDomainLister{mockSvc: svc}
	resources, err := lister.List(context.TODO(), testListerOpts)
	a.Nil(err)
	a.Len(resources, 2)
	a.Equal("first", resources[0].(*CustomerProfilesDomain).String())
	a.Equal("test", resources[1].(*CustomerProfilesDomain).Properties().Get("tag:Environment"))
	svc.AssertExpectations(t)
}

func Test_Mock_CustomerProfilesDomain_Remove(t *testing.T) {
	a := assert.New(t)
	svc := new(mockCustomerProfilesDomainClient)
	svc.On("DeleteDomain", mock.Anything, &customerprofiles.DeleteDomainInput{DomainName: ptr.String("first")}).
		Return(&customerprofiles.DeleteDomainOutput{}, nil)

	domain := CustomerProfilesDomain{svc: svc, Name: ptr.String("first")}
	a.Nil(domain.Remove(context.TODO()))
	svc.AssertExpectations(t)
}
