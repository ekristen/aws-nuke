package resources

import (
	"context"
	"testing"

	"github.com/gotidy/ptr"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"

	"github.com/aws/aws-sdk-go-v2/service/connectcases"
	casestypes "github.com/aws/aws-sdk-go-v2/service/connectcases/types"
)

type mockConnectCasesDomainClient struct {
	mock.Mock
}

func (m *mockConnectCasesDomainClient) ListDomains(ctx context.Context, params *connectcases.ListDomainsInput,
	_ ...func(*connectcases.Options)) (*connectcases.ListDomainsOutput, error) {
	args := m.Called(ctx, params)
	return args.Get(0).(*connectcases.ListDomainsOutput), args.Error(1)
}

func (m *mockConnectCasesDomainClient) ListTagsForResource(ctx context.Context,
	params *connectcases.ListTagsForResourceInput,
	_ ...func(*connectcases.Options)) (*connectcases.ListTagsForResourceOutput, error) {
	args := m.Called(ctx, params)
	return args.Get(0).(*connectcases.ListTagsForResourceOutput), args.Error(1)
}

func (m *mockConnectCasesDomainClient) DeleteDomain(ctx context.Context, params *connectcases.DeleteDomainInput,
	_ ...func(*connectcases.Options)) (*connectcases.DeleteDomainOutput, error) {
	args := m.Called(ctx, params)
	return args.Get(0).(*connectcases.DeleteDomainOutput), args.Error(1)
}

func Test_Mock_ConnectCasesDomain_List(t *testing.T) {
	a := assert.New(t)
	svc := new(mockConnectCasesDomainClient)
	arn := "arn:aws:cases:us-east-2:012345678901:domain/d1"

	svc.On("ListDomains", mock.Anything, mock.Anything).Return(&connectcases.ListDomainsOutput{
		Domains: []casestypes.DomainSummary{{DomainId: ptr.String("d1"), DomainArn: ptr.String(arn), Name: ptr.String("amazon-connect-x")}},
	}, nil)
	svc.On("ListTagsForResource", mock.Anything, &connectcases.ListTagsForResourceInput{Arn: ptr.String(arn)}).
		Return(&connectcases.ListTagsForResourceOutput{Tags: map[string]*string{"Environment": ptr.String("test")}}, nil)

	lister := ConnectCasesDomainLister{mockSvc: svc}
	resources, err := lister.List(context.TODO(), testListerOpts)
	a.Nil(err)
	a.Len(resources, 1)

	domain := resources[0].(*ConnectCasesDomain)
	a.Equal("amazon-connect-x", domain.String())
	a.Equal("test", domain.Properties().Get("tag:Environment"))
	svc.AssertExpectations(t)
}

func Test_Mock_ConnectCasesDomain_Remove(t *testing.T) {
	a := assert.New(t)
	svc := new(mockConnectCasesDomainClient)
	svc.On("DeleteDomain", mock.Anything, &connectcases.DeleteDomainInput{DomainId: ptr.String("d1")}).
		Return(&connectcases.DeleteDomainOutput{}, nil)

	domain := ConnectCasesDomain{svc: svc, ID: ptr.String("d1")}
	a.Nil(domain.Remove(context.TODO()))
	svc.AssertExpectations(t)
}
